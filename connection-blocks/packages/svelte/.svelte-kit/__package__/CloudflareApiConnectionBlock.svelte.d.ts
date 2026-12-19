import type { Wire } from '@ezenki/deploy-commander-installer-interface';
import type { CloudflareApiConnectionBlockOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
type Props = CloudflareApiConnectionBlockOptions & {
    wire: Wire;
    title?: string;
    description?: string;
};
declare const CloudflareApiConnectionBlock: import("svelte").Component<Props, {}, "">;
type CloudflareApiConnectionBlock = ReturnType<typeof CloudflareApiConnectionBlock>;
export default CloudflareApiConnectionBlock;
