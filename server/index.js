import { createApp } from './app.js';
import { getActiveProvider } from './providers/index.js';
import { getQuotaStore } from './translationService.js';
import { usageStore } from './usageStore.js';
import { dailyUsageStore } from './dailyUsageStore.js';

// API_PORT is the local port (see .env.example). Hosting platforms usually set PORT.
const PORT = process.env.API_PORT || process.env.PORT || 3001;

const app = createApp();

app.listen(PORT, '127.0.0.1', () => {
  const provider = getActiveProvider();
  console.log(`Ehh!? translation proxy on http://127.0.0.1:${PORT}`);
  console.log(`Provider: ${provider.name}${provider.isMock ? ' (MOCK: not a real translation)' : ''}`);

  const quotaStore = getQuotaStore(provider, { usageStore, dailyUsageStore });
  quotaStore
    .getStatus()
    .then((quota) => {
      if (provider.quotaPeriod === 'daily') {
        console.log(
          `Daily character budget: ${quota.usedCharacters}/${quota.dailyCharacters} used, ` +
            `${quota.remainingCharacters} remaining ` +
            `(period ${quota.periodStart}, time zone ${quota.timeZone})`
        );
      } else {
        console.log(
          `Monthly character budget: ${quota.usedCharacters}/${quota.monthlyCharacters} used, ` +
            `${quota.remainingCharacters} remaining ` +
            `(period started ${quota.periodStart}, reset day ${quota.resetDay}, ${quota.timeZone})`
        );
      }
    })
    .catch((error) => {
      console.error('[usage] cannot read usage status:', error.message);
    });
});
