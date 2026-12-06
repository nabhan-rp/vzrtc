import type { ChatMessage } from '../types/rtc';
import { sanitizeDownloadFilename } from './vzDeskCatalog';

export interface TranscriptExportMetadata {
  roomSlug: string;
  roomTitle: string;
  exportedBy: string;
  exportedAtIso: string;
  e2eeEnabled?: boolean;
}

function scopeLabelId(msg: ChatMessage): string {
  if (msg.scope === 'admins') return '[Hanya Admin]';
  if (msg.scope === 'dm') return `[Pribadi -> ${msg.targetName || msg.targetId || 'Peserta'}]`;
  return '[Semua Orang]';
}

export function formatChatTranscriptTxt(
  meta: TranscriptExportMetadata,
  messages: ReadonlyArray<ChatMessage>
): string {
  const lines: string[] = [
    `VZ Room — Transkrip Percakapan`,
    `Ruang       : ${meta.roomTitle} (${meta.roomSlug})`,
    `Diekspor    : ${meta.exportedAtIso} oleh ${meta.exportedBy}`,
    `Mode E2EE   : ${meta.e2eeEnabled ? 'Aktif (AES-256-GCM)' : 'Standar (TLS/DTLS)'}`,
    `Jumlah Pesan: ${messages.length}`,
    '========================================================================',
    '',
  ];

  for (const m of messages) {
    if (m.deleted) continue;
    const roleSuffix = m.senderRole ? ` (${m.senderRole})` : '';
    const attachNote = m.attachment
      ? ` [Lampiran: ${m.attachment.fileName} · ${m.attachment.extension}${
          m.attachment.vzDeskAppName ? ` · ${m.attachment.vzDeskAppName}` : ''
        }]`
      : '';
    lines.push(`[${m.timestamp}] ${scopeLabelId(m)} ${m.senderName}${roleSuffix}: ${m.text}${attachNote}`);
  }

  return lines.join('\n') + '\n';
}

export function formatChatTranscriptJson(
  meta: TranscriptExportMetadata,
  messages: ReadonlyArray<ChatMessage>
): string {
  const payload = {
    schema: 'vz-rtc-transcript/v1',
    roomSlug: meta.roomSlug,
    roomTitle: meta.roomTitle,
    exportedBy: meta.exportedBy,
    exportedAt: meta.exportedAtIso,
    e2eeEnabled: Boolean(meta.e2eeEnabled),
    messages: messages
      .filter((m) => !m.deleted)
      .map((m) => ({
        id: m.id,
        timestamp: m.timestamp,
        scope: m.scope || 'everyone',
        senderId: m.senderId,
        senderName: m.senderName,
        senderRole: m.senderRole || 'participant',
        targetId: m.targetId || null,
        targetName: m.targetName || null,
        text: m.text,
        attachment: m.attachment
          ? {
              fileName: m.attachment.fileName,
              extension: m.attachment.extension,
              sizeBytes: m.attachment.sizeBytes,
              vzDeskAppName: m.attachment.vzDeskAppName || null,
              vzDeskSubdomain: m.attachment.vzDeskSubdomain || null,
            }
          : null,
      })),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and applies RFC-4180 CSV quoting.
 */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function formatChatTranscriptCsv(
  meta: TranscriptExportMetadata,
  messages: ReadonlyArray<ChatMessage>
): string {
  const header = [
    'room_slug',
    'timestamp',
    'scope',
    'sender_name',
    'sender_role',
    'target_name',
    'message',
    'attachment_file',
    'vzdesk_app',
  ].join(',');

  const rows = messages
    .filter((m) => !m.deleted)
    .map((m) =>
      [
        csvCell(meta.roomSlug),
        csvCell(m.timestamp),
        csvCell(m.scope || 'everyone'),
        csvCell(m.senderName),
        csvCell(m.senderRole || 'participant'),
        csvCell(m.targetName || ''),
        csvCell(m.text),
        csvCell(m.attachment?.fileName || ''),
        csvCell(m.attachment?.vzDeskAppName || ''),
      ].join(',')
    );

  return [header, ...rows].join('\r\n') + '\r\n';
}

// ============================================================================
// Pure Standards-Compliant PKZIP v2.0 Builder (STORE method, IEEE CRC-32, UTF-8)
// Zero external dependencies — works identically in browser & Node.js
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipInputEntry {
  name: string;
  data: Uint8Array;
  modifiedAt?: Date;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

export function buildZipArchive(entries: ReadonlyArray<ZipInputEntry>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const normalizedPath = entry.name
      .replace(/^\/+/, '')
      .split('/')
      .map((seg) => sanitizeDownloadFilename(seg))
      .filter(Boolean)
      .join('/');
    const nameBytes = encoder.encode(normalizedPath || 'file.bin');
    const crc = computeCrc32(entry.data);
    const size = entry.data.length;
    const { dosTime, dosDate } = toDosTimeDate(entry.modifiedAt || new Date());

    // Local File Header (30 bytes + nameBytes)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag (bit 11)
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); // Compressed size
    lv.setUint32(22, size, true); // Uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, entry.data);

    // Central Directory Header (46 bytes + nameBytes)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, localOffset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    localOffset += localHeader.length + size;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Central dir start disk
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, localOffset, true);
  ev.setUint16(20, 0, true); // Comment length

  const totalLength = localOffset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);
  return output;
}
