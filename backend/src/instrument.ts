// Loaded first by server.ts so crash reporting is ready before anything else runs.
import { initMonitoring } from './services/monitoring';

initMonitoring();
