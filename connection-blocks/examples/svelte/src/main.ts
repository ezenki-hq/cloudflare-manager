import { mount } from 'svelte';
import App from './App.svelte';
import '@ezenki/deploy-commander-manager-sdk-svelte/styles.css';
mount(App, { target: document.getElementById('app')! });
