#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

function tryGitleaks() {
  try {
    execFileSync('gitleaks', ['--version'], { stdio: 'ignore' });
  } catch {
    return false;
  }

  execFileSync('gitleaks', ['protect', '--staged', '--verbose', '--redact'], {
    stdio: 'inherit',
  });
  return true;
}

function runFallbackDiffScan() {
  const stagedFilesOutput = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACM'],
    { encoding: 'utf8' },
  ).trim();

  if (!stagedFilesOutput) {
    return;
  }

  const stagedFiles = stagedFilesOutput.split('\n').filter(Boolean);
  for (const file of stagedFiles) {
    if (file === '.env' || /^\.env\.(?!example$).+/.test(file.split('/').pop() ?? '')) {
      console.error(`Secret scan failed: refusing to commit env file "${file}"`);
      process.exit(1);
    }
  }

  const diff = execFileSync('git', ['diff', '--cached', '-U0'], { encoding: 'utf8' });
  const secretPatterns = [
    { name: 'Private Key', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
    { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'GitHub Token', regex: /\bgh[pousr]_[A-Za-z0-9_]{36,}\b/ },
    { name: 'Stripe Live Key', regex: /\bsk_live_[0-9a-zA-Z]{24,}\b/ },
    { name: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  ];

  const addedLines = diff
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'));

  for (const line of addedLines) {
    for (const pattern of secretPatterns) {
      if (pattern.regex.test(line)) {
        console.error(`Secret scan failed: detected potential ${pattern.name} in staged diff.`);
        process.exit(1);
      }
    }
  }
}

if (!existsSync('.git')) {
  process.exit(0);
}

if (!tryGitleaks()) {
  runFallbackDiffScan();
}
