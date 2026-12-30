// Capability inspection only; no target or external database connection.
import {probeIsolationCapabilities} from './runner-isolation.mjs';
import {postgresCapability} from './independent-postgres.mjs';
console.log(JSON.stringify({version:'atc-runtime-capability-v2',platform:process.platform,architecture:process.arch,node:process.version,
 labels:{trustedLocal:'TRUSTED LOCAL',container:probeIsolationCapabilities().containerRequired.available?'UNSUPPORTED until actual approved-image probe succeeds':'UNSUPPORTED',recorded:'RECORDED',simulated:'SIMULATED'},
 isolation:probeIsolationCapabilities(),postgres:postgresCapability(),actualPostgresAcceptance:'not established by this diagnostic',databaseUrlPrecedence:'DATABASE_URL if nonempty, otherwise POSTGRES_URL; values not inspected or printed'},null,2));
