<script setup lang="ts">
import { onBeforeUnmount, shallowRef, watch } from 'vue';
import type { CloudflareApiBlockState, CloudflareApiConnectionBlockData, CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
import type { Wire } from '@ezenki/deploy-commander-installer-interface';
import { createApiRequestDraft, createCloudflareApiBlockController } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
import { SectionStatus } from '@ezenki/deploy-commander-manager-sdk-vue';
import CloudflareApiRequestForm from './CloudflareApiRequestForm.vue';

const props = withDefaults(defineProps<{ wire: Wire; data: CloudflareApiConnectionBlockData; request?: CloudflareApiConnectOptions; resourceId?: string; autoSelectSingleConnection?: boolean; title?: string; description?: string }>(), { autoSelectSingleConnection: true, title: 'Cloudflare API connection' });
const emit = defineEmits<{ 'data-change': [next: CloudflareApiConnectionBlockData] }>();
const initial: CloudflareApiBlockState = { resources: [], resourceId: undefined, connections: [], selected: [], connectionIds: [], canAdd: true, loading: true, status: { kind: 'loading' }, userSupplied: true, draft: createApiRequestDraft(), validationErrors: [], pending: false, canCreate: false };
const state = shallowRef(initial);
const controller = createCloudflareApiBlockController(props.wire, (next) => { state.value = next; });
watch(() => [props.request, props.resourceId, props.autoSelectSingleConnection, props.data, emit] as const, () => controller.configure({ request: props.request, resourceId: props.resourceId, autoSelectSingleConnection: props.autoSelectSingleConnection, data: props.data, onDataChange: (next) => emit('data-change', next) }), { immediate: true, deep: true });
onBeforeUnmount(() => controller.dispose());
</script>

<template>
  <section class="dcmsdk-section" :aria-busy="state.loading || state.pending">
    <header class="dcmsdk-section-header"><h2 class="dcmsdk-section-title">{{ title }}</h2><p v-if="description">{{ description }}</p></header>
    <div class="dcmsdk-section-body space-y-4">
      <label v-if="state.resources.length > 1" class="dcmsdk-field"><span class="dcmsdk-label">Resource</span><select class="dcmsdk-input" aria-label="Cloudflare API resource" :value="state.resourceId" @change="controller.chooseResource(($event.target as HTMLSelectElement).value)"><option v-for="resource in state.resources" :key="resource.id" :value="resource.id">{{ resource.name }} · {{ resource.manager }} · {{ resource.id }}</option></select></label>
      <button v-for="connection in state.connections" :key="connection.id" type="button" class="dcmsdk-button dcmsdk-button-secondary" :disabled="state.pending || state.connectionIds.includes(connection.id)" @click="controller.select(connection.id)">Select {{ connection.id }}</button>
      <span v-for="connection in state.selected" :key="connection.id" class="dcmsdk-connection-id">{{ connection.id }} <button type="button" :aria-label="`Remove ${connection.id}`" @click="controller.remove(connection.id)">Remove</button></span>
      <CloudflareApiRequestForm v-if="state.userSupplied" :draft="state.draft" :disabled="state.pending" :errors="state.validationErrors" @change="controller.setDraft($event)" />
      <section v-else aria-label="Requested Cloudflare API permissions"><h3>Requested permissions</h3><p v-for="(policy, index) in state.requestSummary?.policies" :key="index">{{ policy.permissionGroups.map(x => 'name' in x ? x.name : x.id).join(', ') }} · {{ policy.scope.type }}</p><p v-for="error in state.validationErrors" :key="error" role="alert">{{ error }}</p></section>
      <button type="button" class="dcmsdk-button dcmsdk-button-primary" :disabled="!state.canCreate" @click="controller.create()">Create Cloudflare API connection</button>
      <button type="button" class="dcmsdk-button dcmsdk-button-secondary" :disabled="state.pending" @click="controller.retry()">Retry</button>
      <SectionStatus :status="state.status" />
    </div>
  </section>
</template>
