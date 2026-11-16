package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/ezenki-hq/cloudflare-manager/backend/internal/auth"
	"github.com/ezenki-hq/cloudflare-manager/backend/internal/commander"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Getenv, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

type statePruner interface {
	Prune(context.Context, time.Time) (int, error)
}

func run(ctx context.Context, getenv func(string) string, stdout io.Writer) error {
	managerID := strings.TrimSpace(getenv("MANAGER_ID"))
	managerAPI := strings.TrimRight(strings.TrimSpace(getenv("MANAGER_API")), "/")
	managerPassword := getenv("MANAGER_PASSWORD")
	if managerID == "" || managerAPI == "" || managerPassword == "" {
		return errors.New("MANAGER_ID, MANAGER_API, and MANAGER_PASSWORD are required")
	}
	client, err := commander.NewClient(managerAPI, managerID, managerPassword, &http.Client{Timeout: 12 * time.Second})
	if err != nil {
		return errors.New("Commander configuration is invalid")
	}
	verifyCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	err = client.VerifyManager(verifyCtx)
	cancel()
	if err != nil {
		return fmt.Errorf("verify Commander manager: %w", err)
	}
	store, err := auth.NewPendingStore(client, managerID, managerPassword)
	if err != nil {
		return errors.New("OAuth state cleanup could not be configured")
	}
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	return prunePeriodically(ctx, store, ticker.C, time.Now, stdout)
}

func prunePeriodically(ctx context.Context, store statePruner, ticks <-chan time.Time, now func() time.Time, stdout io.Writer) error {
	prune := func() error {
		if err := ctx.Err(); err != nil {
			return nil
		}
		pruneCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
		count, err := store.Prune(pruneCtx, now())
		cancel()
		if ctx.Err() != nil {
			return nil
		}
		if err != nil {
			_, writeErr := fmt.Fprintln(stdout, "OAuth state cleanup failed; will retry on the next interval.")
			return writeErr
		}
		_, err = fmt.Fprintf(stdout, "Removed %d expired OAuth states.\n", count)
		return err
	}
	if err := prune(); err != nil {
		return err
	}
	for {
		select {
		case <-ctx.Done():
			return nil
		case _, ok := <-ticks:
			if !ok {
				return nil
			}
			if err := prune(); err != nil {
				return err
			}
		}
	}
}
