import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { Wire } from '@ezenki/deploy-commander-installer-interface';
import CloudflareApiConnectionBlock from './CloudflareApiConnectionBlock.svelte';
const wire = { sendRPC: async ({ request, payload }: any) => ({ ok: true, result: request === 'getManager' ? 'consumer' : { items: [], total: 0, limit: 50, offset: payload.offset ?? 0 } }) } as unknown as Wire;
const selectableResource = { id: 'resource-1', name: 'Cloudflare API', type: 'cloudflare-api', manager: 'owner', external: true, created_at: '', updated_at: '' };

describe('Svelte Cloudflare API connection block', () => {
  afterEach(cleanup);
  it('renders the user request form when request is omitted', () => {
    render(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, onDataChange: () => {} } });
    expect(screen.getByLabelText('Permission group name')).toBeTruthy();
  });
  it('shows manager supplied settings read-only', async () => {
    render(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, request: { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] }, onDataChange: () => {} } });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Requested Cloudflare API permissions' }).textContent).toContain('DNS Read'));
    await waitFor(() => expect(screen.queryByLabelText('Permission group name')).toBeNull());
  });
  it('does not fall back to user input for an invalid supplied request', async () => {
    render(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, request: { policies: [] }, onDataChange: () => {} } });
    await waitFor(() => expect(screen.getByText('Manager supplied an invalid Cloudflare API request')).toBeTruthy());
    await waitFor(() => expect(screen.queryByLabelText('Permission group name')).toBeNull());
  });
  it('passes the edited request through the owner and preserves it after cancellation', async () => {
    const startInterface = vi.fn(async (input: any) => ({ close: Promise.resolve({ manager: 'owner', ok: true, result: { kind: 'cancelled' } }) }));
    const actionWire = { sendRPC: async ({ request, payload }: any) => ({ ok: true, result: request === 'getManager' ? 'consumer' : { items: request === 'getResources' ? [selectableResource] : [], total: request === 'getResources' ? 1 : 0, limit: 50, offset: payload.offset ?? 0 } }), startInterface } as unknown as Wire;
    const onDataChange = vi.fn();
    render(CloudflareApiConnectionBlock, { props: { wire: actionWire, data: { connectionIds: [] }, onDataChange } });
    const groups = screen.getAllByLabelText('Permission group name');
    await fireEvent.input(groups[0], { target: { value: 'DNS Read' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Add policy' }));
    await fireEvent.input(screen.getAllByLabelText('Permission group name')[1], { target: { value: 'R2 Write' } });
    await fireEvent.change(screen.getAllByLabelText('Scope')[1], { target: { value: 'r2-bucket' } });
    await fireEvent.change(screen.getByLabelText('Scope selection'), { target: { value: 'exact' } });
    await fireEvent.input(screen.getByLabelText('Bucket name'), { target: { value: 'archive' } });
    await fireEvent.change(screen.getByLabelText('Jurisdiction'), { target: { value: 'eu' } });
    const create = screen.getByRole('button', { name: 'Create Cloudflare API connection' });
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(create);
    await waitFor(() => expect(startInterface).toHaveBeenCalledOnce());
    expect(startInterface.mock.calls[0][0].metadata.metadata.policies).toEqual([
      { permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } },
      { permissionGroups: [{ name: 'R2 Write' }], scope: { type: 'r2-bucket', buckets: [{ name: 'archive', jurisdiction: 'eu' }] } },
    ]);
    await waitFor(() => expect((screen.getAllByLabelText('Permission group name')[0] as HTMLInputElement).value).toBe('DNS Read'));
    expect(onDataChange).not.toHaveBeenCalled();
  });
});
