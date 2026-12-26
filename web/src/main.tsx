import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { createInferenceWorker } from './inference/createWorker';
import { loadModelPreferWorker } from './inference/workerClient';
import type { AppMode } from './inference/outcome';
import { isSampleId } from './samples/procedural';
import '@fontsource-variable/fraunces/index.css';
import '@fontsource-variable/geist/index.css';
import './index.css';

function readMode(): AppMode {
  const m = new URLSearchParams(window.location.search).get('mode');
  return m === 'simulation' || m === 'evaluation' ? m : 'local';
}

const mode = readMode();
const sample = new URLSearchParams(window.location.search).get('sample');
const modelExpected = mode === 'local' ? __RIPECHECK_HAS_ACTIVE_MODEL__ : true;

// Start installation alongside app startup. A cold page can still load its model before
// the worker takes control. Only requests made under its control warm the runtime cache.
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  void navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: './' }).catch(() => undefined);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App
      mode={mode}
      initialSample={isSampleId(sample) ? sample : null}
      mediaDevices={navigator.mediaDevices ?? null}
      loadModel={() =>
        loadModelPreferWorker(
          {
            mode,
            baseUrl: document.baseURI,
            modelExpected,
            fetchFn: (url) => fetch(url, { credentials: 'same-origin' }),
            loadRuntime: (base) => import('./inference/ortRuntime').then((m) => m.loadOrtRuntime(base)),
          },
          typeof Worker === 'function' ? createInferenceWorker : null,
        )
      }
    />
  </StrictMode>,
);
