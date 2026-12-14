// Health check used by the deploy job.
// Polls GET /health until it answers 200, or gives up after ~60 seconds.
// Exit code 0 = healthy, 1 = unhealthy (this triggers the rollback step).
const port = process.env.APP_PORT || 3000;
const url = `http://localhost:${port}/health`;
const maxAttempts = 30;
const delayMs = 2000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        console.log(`Healthy after ${attempt} attempt(s): ${url}`);
        process.exit(0);
      }
      console.log(`Attempt ${attempt}/${maxAttempts}: HTTP ${res.status}`);
    } catch (err) {
      console.log(`Attempt ${attempt}/${maxAttempts}: ${err.message}`);
    }
    await sleep(delayMs);
  }
  console.error(`Unhealthy: ${url} did not answer 200 in time`);
  process.exit(1);
}

void main();
