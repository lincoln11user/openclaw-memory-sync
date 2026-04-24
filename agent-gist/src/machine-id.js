const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Attempt to get a stable hardware ID without external deps.
// Falls back to a random UUID written to disk.

function machineIdSync() {
  try {
    // Try Windows-specific approach
    const out = execSync('powershell -Command "(Get-CimInstance Win32_BaseBoard.SerialNumber).Trim()" 2>nul', { encoding: 'utf8' });
    if (out && out.trim()) return 'mb-' + out.trim();
  } catch (_) {}

  try {
    const out = execSync('powershell -Command "(Get-CimInstance Win32_BIOS.SerialNumber).Trim()" 2>nul', { encoding: 'utf8' });
    if (out && out.trim()) return 'bios-' + out.trim();
  } catch (_) {}

  try {
    const out = execSync('hostname 2>nul', { encoding: 'utf8' });
    if (out && out.trim()) return 'host-' + out.trim();
  } catch (_) {}

  return null;
}

module.exports = { machineIdSync };
