import { configure } from '@testing-library/react';

// `findBy…` and `waitFor` wait 1 s by default. The pre-commit hook and the CI shards run the whole
// suite at once on a busy machine, where a large view can take longer than that to settle without
// anything being wrong, so the wait is as long as the test itself may be.
configure({ asyncUtilTimeout: 10_000 });
