#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Command } from 'commander';
import { launch } from './browser.js';
import { ClaudeLLM, GiveUpError, runAgent } from './agent.js';
import { replay } from './verify.js';
import { slug, toSpec } from './codegen.js';
import type { Plan } from './types.js';


const program = new Command()
  .name('pw-agent')
  .description('Describe a test in plain English; an AI agent drives a real browser and writes a Playwright spec.');

program
  .command('write')
  .description('Let the agent explore the app and write a spec for a scenario')
  .argument('<scenario>', 'what the test should do, in plain English')
  .requiredOption('-u, --url <url>', 'where the test starts, e.g. http://localhost:4173/#/login')
  .option('-o, --out <file>', 'spec file to write (default: generated/<title>.spec.ts)')
  .option('-m, --model <id>', 'Claude model', process.env.PW_AGENT_MODEL || 'claude-sonnet-5-5')
  .option('--max-turns <n>', 'agent turn budget', '30')
  .option('--headed', 'show the browser')
  .action(async (scenario: string, o) => {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY to run the agent (or use "replay" with a saved plan).');
    const browser = await launch(!o.headed);
    try {
      console.log(`Scenario: ${scenario}\n`);
      const plan = await runAgent(await browser.newPage(), {
        scenario,
        startUrl: o.url,
        llm: new ClaudeLLM(o.model),
        maxTurns: Number(o.maxTurns),
        log: (l) => console.log(l),
      });
      console.log('\nVerifying in a fresh browser session...');
      const fresh = await browser.newContext();
      const result = await replay(await fresh.newPage(), plan);
      const out = o.out ?? `generated/${slug(plan.title)}.spec.ts`;
      save(out, plan);
      if (!result.ok) {
        console.error(`\n✘ Replay failed at step ${result.failedStep! + 1}: ${result.error}\nSpec saved for review: ${out}`);
        process.exitCode = 1;
      } else console.log(`\n✔ Spec passes on replay: ${out}`);
    } catch (err) {
      if (err instanceof GiveUpError) {
        console.error(`\n⚠ The agent could not complete the scenario:\n  ${err.message}\nThis is often a real bug or a scenario that doesn't match the app.`);
        process.exitCode = 3;
      } else throw err;
    } finally {
      await browser.close();
    }
  });

program
  .command('replay')
  .description('Run a saved plan in a fresh browser and regenerate its spec (no AI needed)')
  .argument('<plan.json...>')
  .option('--base-url <url>', 'override the base URL (e.g. a staging environment)')
  .option('-d, --out-dir <dir>', 'where to write specs', 'generated')
  .action(async (files: string[], o) => {
    const browser = await launch(true);
    let failed = 0;
    try {
      for (const f of files) {
        const plan: Plan = JSON.parse(readFileSync(f, 'utf8'));
        if (o.baseUrl) plan.baseUrl = o.baseUrl;
        console.log(`\n${plan.title}`);
        const ctx = await browser.newContext();
        const r = await replay(await ctx.newPage(), plan, (l) => console.log(l));
        await ctx.close();
        if (r.ok) save(`${o.outDir}/${slug(plan.title)}.spec.ts`, plan);
        else failed++;
      }
    } finally {
      await browser.close();
    }
    console.log(`\n${files.length - failed}/${files.length} plans replayed cleanly`);
    process.exitCode = failed ? 1 : 0;
  });

function save(specPath: string, plan: Plan) {
  mkdirSync(dirname(specPath), { recursive: true });
  writeFileSync(specPath, toSpec(plan));
  writeFileSync(specPath.replace(/\.spec\.ts$/, '.plan.json'), JSON.stringify(plan, null, 2) + '\n');
}

program.parseAsync().catch((err: Error) => {
  console.error(`error: ${err.message}`);
  process.exit(2);
});
