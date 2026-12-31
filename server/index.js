// server/index.js
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const { testPgConnection } = require('./pg');
const app = require('./app');
const { eventsModule } = app;

// Clinical event notification scheduler
const checkAndSendNotifications = eventsModule.checkAndSendNotifications;
if (typeof checkAndSendNotifications === 'function') {
  const { checkTreatmentReminders } = require('./routes/treatments');
  function runNotificationScheduler() {
    checkAndSendNotifications().catch(err => {
      console.error('[Notifications]', err);
    });
    checkTreatmentReminders().catch(err => {
      console.error('[Treatment reminders]', err.message);
    });
  }

  // First run after the tables are ready, then every 15 minutes.
  setTimeout(runNotificationScheduler, 2 * 60 * 1000);
  setInterval(runNotificationScheduler, 15 * 60 * 1000);
} else {
  console.log('ℹ️ checkAndSendNotifications not exported from routes/events, scheduler skipped');
}

testPgConnection()
  .then(() => require('./services/shrinkImages').shrinkStoredImages())
  .then(() => require('./services/nightlyBackup').startNightlyBackup())
  .then(() => require('./services/dailyReminder').startDailyReminders())
  .catch(err => {
    console.error('❌ Startup database step failed:', err.message);
  });

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`💪 StrongFlow server running on port ${PORT}`);
});