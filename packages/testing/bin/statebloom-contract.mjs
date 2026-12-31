#!/usr/bin/env node
// `statebloom-contract [--base <ref>] [--fail-on-removed] [--json] [--root <dir>]`: see lib/contract.mjs.
import process from 'node:process';
import { runContractCli } from '../lib/contract.mjs';

process.exitCode = await runContractCli(process.argv.slice(2));
