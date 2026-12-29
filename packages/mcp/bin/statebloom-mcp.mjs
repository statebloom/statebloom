#!/usr/bin/env node
// `statebloom-mcp`: see src/server.ts. A thin shim over the compiled module.
import process from 'node:process';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from '../dist/server.js';

serveStdio(() => createServer(process.cwd()));
