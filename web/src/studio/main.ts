/// <reference types="vite/client" />

if (!import.meta.env.DEV) {
  throw new Error('41AT Developer Map Studio is strictly available in Vite dev mode.');
}

const loadingText = document.getElementById('loading-text');
if (loadingText) {
  loadingText.textContent = 'Studio çekirdeği başlatılıyor...';
}
