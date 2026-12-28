// Not for merge. A high CodeQL alert on purpose, to see the `main` ruleset block this pull request (#638).
import { connect } from 'node:tls';

export const open = () => connect({ host: 'example.com', port: 443, rejectUnauthorized: false });
