import { checkCodebuddyHealth } from '../codebuddy-cli.js';
import { readDynamicModelCatalog } from '../local-catalog.js';

function printHelp(): void {
  const help = [
    'Usage: node <skill-dir>/scripts/inspect-buddy.mjs [options]',
    '',
    'Inspects local CodeBuddy CLI installation, login state, and live model multipliers.',
    'Performs zero autonomous outbound update/telemetry HTTP requests.',
    '',
    'Options:',
    '  --probe-auth   Run a 0-credit live connectivity probe using hy4flash-free',
    '  --only-free    Filter output models list to effectiveMultiplier === 0',
    '  --help, -h     Show this help message',
  ].join('\n');
  process.stdout.write(`${help}\n`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  const probeAuth = argv.includes('--probe-auth');
  const onlyFree = argv.includes('--only-free');

  const health = await checkCodebuddyHealth({ probeAuth });
  const catalog = readDynamicModelCatalog(health.availableModels);

  const filteredModels = onlyFree
    ? catalog.models.filter((m) => m.effectiveMultiplier === 0)
    : catalog.models;

  const recommendedFreeModels = catalog.models
    .filter((m) => m.cliSupported && m.effectiveMultiplier === 0)
    .map((m) => ({
      id: m.id,
      name: m.name,
      label: m.effectiveCreditsLabel,
    }));

  const payload = {
    ready: health.ready,
    installed: health.installed,
    loginDetected: health.loginDetected,
    ...(health.version ? { version: health.version } : {}),
    ...(health.executable
      ? { executableKind: health.executable.kind, executablePath: health.executable.displayPath }
      : {}),
    catalogSource: catalog.source,
    catalogSyncedAt: catalog.syncedAt,
    recommendedFreeModels,
    activePromotions: catalog.activePromotions,
    models: filteredModels.map((m) => ({
      id: m.id,
      name: m.name,
      cliSupported: m.cliSupported,
      effectiveCreditsLabel: m.effectiveCreditsLabel,
      effectiveMultiplier: m.effectiveMultiplier,
      ...(m.maxInputTokens ? { maxInputTokens: m.maxInputTokens } : {}),
      ...(m.maxOutputTokens ? { maxOutputTokens: m.maxOutputTokens } : {}),
      ...(m.promotion?.active ? { activePromoLabel: m.promotion.label } : {}),
    })),
    ...(health.authProbe ? { authProbe: health.authProbe } : {}),
    ...(health.setupGuide ? { setupGuide: health.setupGuide } : {}),
  };

  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  if (!health.ready) {
    process.exitCode = 2;
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stdout.write(`${JSON.stringify({ ready: false, error: message }, null, 2)}\n`);
  process.exit(1);
});
