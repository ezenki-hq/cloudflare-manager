<script setup lang="ts">
import { ref } from 'vue';
import { CloudflareApiConnectionBlock } from '@ezenki/deploy-commander-cloudflare-api-connection-vue';
import type { CloudflareApiConnectionBlockData, CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-vue';
import type { Wire } from '@ezenki/deploy-commander-installer-interface';
const wire = {} as Wire;
const data = ref<CloudflareApiConnectionBlockData>({ connectionIds: [] });
const request: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] };
const update = (next: CloudflareApiConnectionBlockData) => { data.value = next; };
</script>
<template>
  <CloudflareApiConnectionBlock :wire="wire" :data="data" :request="request" @data-change="update" />
  <CloudflareApiConnectionBlock :wire="wire" :data="data" @data-change="update" />
</template>
