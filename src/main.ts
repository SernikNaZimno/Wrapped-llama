import { invoke } from '@tauri-apps/api/core';
import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';

mount(App, { target: document.getElementById('app')! });

// Okno jest ukryte, dopóki nie ma czego pokazać.
void invoke('window_ready');
