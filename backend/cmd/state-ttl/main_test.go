package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fakeStore struct {
	calls   atomic.Int32
	fail    atomic.Bool
	active  atomic.Int32
	overlap atomic.Bool
}

func (s *fakeStore) Prune(ctx context.Context, now time.Time) (int, error) {
	if s.active.Add(1) != 1 {
		s.overlap.Store(true)
	}
	defer s.active.Add(-1)
	s.calls.Add(1)
	if s.fail.Swap(false) {
		return 0, fmt.Errorf("secret-value failure")
	}
	return 3, nil
}

type safeBuffer struct {
	mu sync.Mutex
	b  strings.Builder
}

func (b *safeBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.b.Write(p)
}
func (b *safeBuffer) String() string { b.mu.Lock(); defer b.mu.Unlock(); return b.b.String() }

func TestPrunePeriodicallyRunsImmediatelyAndRetriesNextTick(t *testing.T) {
	store := &fakeStore{}
	store.fail.Store(true)
	ticks := make(chan time.Time, 1)
	ctx, cancel := context.WithCancel(context.Background())
	var out safeBuffer
	done := make(chan error, 1)
	go func() { done <- prunePeriodically(ctx, store, ticks, time.Now, &out) }()
	deadline := time.After(time.Second)
	for store.calls.Load() < 1 {
		select {
		case <-deadline:
			t.Fatal("initial pass did not run")
		default:
			time.Sleep(time.Millisecond)
		}
	}
	ticks <- time.Now()
	for store.calls.Load() < 2 {
		select {
		case <-time.After(time.Millisecond):
		case <-deadline:
			t.Fatal("tick pass did not run")
		}
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if store.overlap.Load() {
		t.Fatal("prune passes overlapped")
	}
	if strings.Contains(out.String(), "secret-value") || !strings.Contains(out.String(), "Removed 3 expired OAuth states.") {
		t.Fatalf("unsafe or missing output: %q", out.String())
	}
}

func TestPrunePeriodicallyCancellationStopsBlockedPrune(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	entered := make(chan struct{})
	done := make(chan error, 1)
	store := pruneFunc(func(ctx context.Context, _ time.Time) (int, error) { close(entered); <-ctx.Done(); return 0, ctx.Err() })
	go func() { done <- prunePeriodically(ctx, store, make(chan time.Time), time.Now, &strings.Builder{}) }()
	select {
	case <-entered:
	case <-time.After(time.Second):
		t.Fatal("initial prune did not start")
	}
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("pruner did not stop")
	}
}

type pruneFunc func(context.Context, time.Time) (int, error)

func (f pruneFunc) Prune(c context.Context, t time.Time) (int, error) { return f(c, t) }

func ttlServer(identity string, queryStatus int, deleted int) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, password, ok := r.BasicAuth()
		if !ok || user != "manager-1" || password != "secret-value" {
			http.Error(w, "bad credentials", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/manager":
			_ = json.NewEncoder(w).Encode(map[string]string{"id": identity})
		case "/api/v1/database/query":
			if queryStatus != http.StatusOK {
				http.Error(w, "query failed", queryStatus)
				return
			}
			var body struct {
				Query string `json:"query"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if !strings.Contains(body.Query, "DELETE oauth_pending_state WHERE expires_at <= $now RETURN BEFORE") {
				http.Error(w, "unexpected query", http.StatusBadRequest)
				return
			}
			rows := make([]string, deleted)
			for i := range rows {
				rows[i] = fmt.Sprintf(`{"id":"expired-%d"}`, i)
			}
			_, _ = fmt.Fprintf(w, `{"results":[{"statement":0,"status":"OK","result":[%s]}]}`, strings.Join(rows, ","))
		default:
			http.NotFound(w, r)
		}
	}))
}

func env(api, id, password string) func(string) string {
	values := map[string]string{"MANAGER_API": api, "MANAGER_ID": id, "MANAGER_PASSWORD": password}
	return func(key string) string { return values[key] }
}

func TestRunStartsPersistentPruner(t *testing.T) {
	server := ttlServer("manager-1", http.StatusOK, 3)
	defer server.Close()
	var out safeBuffer
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- run(ctx, env(server.URL+"/api/v1", "manager-1", "secret-value"), &out) }()
	deadline := time.After(time.Second)
	for !strings.Contains(out.String(), "Removed 3 expired OAuth states.") {
		select {
		case <-time.After(time.Millisecond):
		case <-deadline:
			t.Fatal("initial prune not observed")
		}
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), "secret-value") {
		t.Fatal("output leaked manager password")
	}
}

func TestRunRejectsMissingOrMalformedCredentials(t *testing.T) {
	for _, tc := range []struct {
		name   string
		values map[string]string
	}{
		{"missing", map[string]string{"MANAGER_ID": "manager-1", "MANAGER_API": "http://localhost/api/v1"}},
		{"malformed api", map[string]string{"MANAGER_ID": "manager-1", "MANAGER_API": "not-a-url", "MANAGER_PASSWORD": "secret-value"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := run(context.Background(), func(k string) string { return tc.values[k] }, &strings.Builder{}); err == nil {
				t.Fatal("expected configuration failure")
			}
		})
	}
}

func TestRunRejectsDifferentManagerIdentity(t *testing.T) {
	server := ttlServer("other-manager", http.StatusOK, 0)
	defer server.Close()
	err := run(context.Background(), env(server.URL+"/api/v1", "manager-1", "secret-value"), &strings.Builder{})
	if err == nil || !strings.Contains(err.Error(), "identity") {
		t.Fatalf("error = %v", err)
	}
}

func TestRunReportsDatabaseFailureWithoutSecrets(t *testing.T) {
	server := ttlServer("manager-1", http.StatusBadGateway, 0)
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var out safeBuffer
	done := make(chan error, 1)
	go func() { done <- run(ctx, env(server.URL+"/api/v1", "manager-1", "secret-value"), &out) }()
	deadline := time.After(time.Second)
	for !strings.Contains(out.String(), "OAuth state cleanup failed; will retry on the next interval.") {
		select {
		case <-time.After(time.Millisecond):
		case <-deadline:
			t.Fatal("safe cleanup failure was not reported")
		}
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatalf("cancellation returned %v", err)
	}
	if strings.Contains(out.String(), "secret-value") {
		t.Fatalf("output leaked secret: %q", out.String())
	}
}
