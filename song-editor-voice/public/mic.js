// Runs on the audio thread and hands raw samples back to the page.
registerProcessor(
  'mic',
  class extends AudioWorkletProcessor {
    process([input]) {
      if (input[0]) this.port.postMessage(input[0].slice());
      return true;
    }
  },
);
