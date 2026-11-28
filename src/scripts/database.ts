import { messages } from '../messages.js';
import { readStorageConfig } from '../config.js';
import { SqliteStore } from '../storage/database.js';
import { restoreBackup } from '../storage/restore.js';
import { backupExisting } from '../storage/backup.js';

try {
  const [command, source, target] = process.argv.slice(2);
  if (command === 'restore') {
    if (!source || !target) throw new Error(messages.cli.restoreUsage);
    await restoreBackup(source, target);
    console.log(messages.cli.restoreDone(target));
  } else if (command === 'migrate' || command === 'backup') {
    const config = readStorageConfig();
    if (command === 'backup') {
      console.log(await backupExisting(config.path, config.backupDirectory, config.backupKeep));
    } else {
      const store = new SqliteStore(config.path, config.backupDirectory, config.backupKeep);
      try {
        await store.backupBeforeMigration();
        store.open();
        console.log(messages.cli.schemaReady);
      } finally { await store.close(); }
    }
  } else throw new Error(messages.cli.invalidDatabaseCommand);
} catch (error) { console.error(error instanceof Error ? error.message : messages.cli.databaseFailed); process.exitCode = 1; }
