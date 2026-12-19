import React from 'react';
import { createRoot } from 'react-dom/client';
import { CloudflareApiConnectionBlock } from '@ezenki/deploy-commander-cloudflare-api-connection-react';
import type { CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-react';
import '@ezenki/deploy-commander-manager-sdk-react/styles.css';
import type { Wire } from '@ezenki/deploy-commander-installer-interface';
const wire = {} as Wire;
const request: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] };
function App() {
  const [data, setData] = React.useState({ connectionIds: [] as readonly string[] });
  return <><CloudflareApiConnectionBlock wire={wire} data={data} onDataChange={setData} request={request} /><CloudflareApiConnectionBlock wire={wire} data={data} onDataChange={setData} /></>;
}
createRoot(document.getElementById('root')!).render(<App />);
