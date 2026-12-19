import type { ApiRequestDraft } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
type Props = {
    draft: ApiRequestDraft;
    disabled: boolean;
    errors: readonly string[];
    onChange(next: ApiRequestDraft): void;
};
declare const CloudflareApiRequestForm: import("svelte").Component<Props, {}, "">;
type CloudflareApiRequestForm = ReturnType<typeof CloudflareApiRequestForm>;
export default CloudflareApiRequestForm;
