// Runs in a worker because browsers slow down timers of pages in the background.
setInterval(() => postMessage(0), 500);
