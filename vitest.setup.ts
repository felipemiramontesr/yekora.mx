import { configure } from '@testing-library/react';

// `findBy…` and `waitFor` wait 1 s by default. The pre-commit hook and the CI shards run the whole
// suite at once on a busy machine, where a large view can take longer than that to settle without
// anything being wrong, so the wait is as long as the test itself may be.
configure({ asyncUtilTimeout: 10_000 });

// No test leaves the machine: a component that asks the API when it loads (FC 128) would reach the
// real store and show its answer. A test that needs an answer gives its own `fetch`; only the
// servers a test starts on this machine are reached.
const machineFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const { hostname } = new URL(
    input instanceof Request ? input.url : input,
    'http://localhost'
  );
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
    ? machineFetch(input, init)
    : Promise.reject(new TypeError('No network in tests'));
};
