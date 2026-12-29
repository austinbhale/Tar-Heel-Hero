import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usualDelay } from '../public/assets/js/modules/calibrate.js';

test('the usual delay is found, even with one wild tap', () => {
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.011, `${actual}`);
    near(usualDelay([3.1, 4.12, 5.09, 6.11, 7.6, 8.1, 9.1, 10.13]), 0.11);
    near(usualDelay([2.96, 3.97, 4.95, 5.96, 6.98, 7.96, 8.95, 9.96]), -0.04);
    near(usualDelay([3.28, 4.3, 5.31, 6.3, 7.29, 8.3, 9.32, 10.3]), 0.3);
});

test('taps that do not follow the clicks give no answer', () => {
    assert.equal(usualDelay([3.1, 4.5, 5.9, 6.2, 7.6, 8.0, 9.4, 10.65]), null);
});
