import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import CloudflareApiConnectionBlock from './CloudflareApiConnectionBlock.svelte';
const wire = { sendRPC: async ({ request, payload }) => ({ ok: true, result: request === 'getManager' ? 'consumer' : { items: [], total: 0, limit: 50, offset: payload.offset ?? 0 } }) };
const selectableResource = { id: 'resource-1', name: 'Cloudflare API', type: 'cloudflare-api', manager: 'owner', external: true, created_at: '', updated_at: '' };
describe('Svelte Cloudflare API connection block', () => {
    afterEach(cleanup);
    it('renders the user request form when request is omitted', () => {
        render(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, onDataChange: () => { } } });
        expect(screen.getByLabelText('Permission group name')).toBeTruthy();
    });
    it('shows manager supplied settings read-only', async () => {
        render(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, request: { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] }, onDataChange: () => { } } });
        await waitFor(() => expect(screen.getByRole('region', { name: 'Requested Cloudflare API permissions' }).textContent).toContain('DNS Read'));
        await waitFor(() => expect(screen.queryByLabelText('Permission group name')).toBeNull());
    });
    it('does not fall back to user input for an invalid supplied request', async () => {
        render(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, request: { policies: [] }, onDataChange: () => { } } });
        await waitFor(() => expect(screen.getByText('Manager supplied an invalid Cloudflare API request')).toBeTruthy());
        await waitFor(() => expect(screen.queryByLabelText('Permission group name')).toBeNull());
    });
    it('passes the edited request through the owner and preserves it after cancellation', async () => {
        const startInterface = vi.fn(async (input) => ({ close: Promise.resolve({ manager: 'owner', ok: true, result: { kind: 'cancelled' } }) }));
        const actionWire = { sendRPC: async ({ request, payload }) => ({ ok: true, result: request === 'getManager' ? 'consumer' : { items: request === 'getResources' ? [selectableResource] : [], total: request === 'getResources' ? 1 : 0, limit: 50, offset: payload.offset ?? 0 } }), startInterface };
        const onDataChange = vi.fn();
        render(CloudflareApiConnectionBlock, { props: { wire: actionWire, data: { connectionIds: [] }, onDataChange } });
        const group = screen.getByLabelText('Permission group name');
        await fireEvent.input(group, { target: { value: 'DNS Read' } });
        const create = screen.getByRole('button', { name: 'Create Cloudflare API connection' });
        await waitFor(() => expect(create.disabled).toBe(false));
        await fireEvent.click(create);
        await waitFor(() => expect(startInterface).toHaveBeenCalledOnce());
        expect(startInterface.mock.calls[0][0].metadata.metadata.policies[0].permissionGroups).toEqual([{ name: 'DNS Read' }]);
        await waitFor(() => expect(screen.getByLabelText('Permission group name').value).toBe('DNS Read'));
        expect(onDataChange).not.toHaveBeenCalled();
    });
});
