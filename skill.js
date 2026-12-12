#!/usr/bin/env node
import { execSync } from 'node:child_process';

const cwd = import.meta.dirname;

function hasDependencies() {
  try {
    execSync('npm ls --all --omit=dev', { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

try {
  if (!hasDependencies()) {
    // stdout is reserved for the resulting JSON
    execSync('npm install --omit=dev', { cwd, stdio: ['ignore', 2, 2] });
  }
  await import('./bin/readreddit.js');
} catch (error) {
  console.error(`readreddit: ${error.message}`);
  process.exitCode = error.status || 1;
}
