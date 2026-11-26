test('zero batch pause is honored instead of replaced by the default', () => {
  const original = process.env.LLM_BATCH_PAUSE_MS;
  process.env.LLM_BATCH_PAUSE_MS = '0';
  try {
    let pause;
    jest.isolateModules(() => { pause = require('../utils/llmUtils').LLM_BATCH_PAUSE_MS; });
    expect(pause).toBe(0);
  } finally {
    if (original === undefined) delete process.env.LLM_BATCH_PAUSE_MS;
    else process.env.LLM_BATCH_PAUSE_MS = original;
  }
});
