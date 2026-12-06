export type VzDeskCategory =
  | 'Dokumen & Publikasi'
  | 'Visual, Diagram & 3D'
  | 'Analitik & Kuantitatif'
  | 'Komunikasi & Tim'
  | 'Pintasan & Brankas';

export interface VzDeskFileSpec {
  extension: string; // includes leading dot, lowercase e.g. ".vzdoc"
  appName: string;
  subdomain: string;
  mimeType: string;
  category: VzDeskCategory;
  summary: string;
  encryptedAtRest?: boolean;
}

/**
 * Official VZ Desk Ecosystem File Extensions (17 native ZIP v2.0.0 extensions + .vzdesk cloud shortcut + .anf encrypted vault)
 */
export const VZ_DESK_FILE_SPECS: ReadonlyArray<VzDeskFileSpec> = [
  // 01. Dokumen & Publikasi (6)
  {
    extension: '.vzdoc',
    appName: 'VZ Docs',
    subdomain: 'docs.vz.gay',
    mimeType: 'application/vnd.vzdesk.doc+zip',
    category: 'Dokumen & Publikasi',
    summary: 'Dokumen pengolah kata lengkap dengan tata letak, sitasi & aset gambar',
  },
  {
    extension: '.vzsheet',
    appName: 'VZ Sheets',
    subdomain: 'sheets.vz.gay',
    mimeType: 'application/vnd.vzdesk.sheet+zip',
    category: 'Dokumen & Publikasi',
    summary: 'Buku kerja spreadsheet berisi sel, formula, gaya & format angka',
  },
  {
    extension: '.vzslide',
    appName: 'VZ Presentations',
    subdomain: 'presentations.vz.gay',
    mimeType: 'application/vnd.vzdesk.slide+zip',
    category: 'Dokumen & Publikasi',
    summary: 'Dek presentasi multi-slide, tema editorial & media tertanam',
  },
  {
    extension: '.vzform',
    appName: 'VZ Forms',
    subdomain: 'forms.vz.gay',
    mimeType: 'application/vnd.vzdesk.form+zip',
    category: 'Dokumen & Publikasi',
    summary: 'Skema formulir survei, aturan validasi & rekap respons',
  },
  {
    extension: '.vzdiary',
    appName: 'VZ Diary',
    subdomain: 'diary.vz.gay',
    mimeType: 'application/vnd.vzdesk.diary+zip',
    category: 'Dokumen & Publikasi',
    summary: 'Buku catatan & jurnal multi-entri lengkap dengan suasana & tag',
  },
  {
    extension: '.vzpress',
    appName: 'VZ Press',
    subdomain: 'press.vz.gay',
    mimeType: 'application/vnd.vzdesk.press+zip',
    category: 'Dokumen & Publikasi',
    summary: 'Edisi publikasi cetak multi-kolom A4 & tata letak buletin',
  },

  // 02. Visual, Diagram & 3D (5)
  {
    extension: '.vzflow',
    appName: 'VZ Flowcharts',
    subdomain: 'flowcharts.vz.gay',
    mimeType: 'application/vnd.vzdesk.flow+zip',
    category: 'Visual, Diagram & 3D',
    summary: 'Diagram alir, simpul arsitektur & konektor terstruktur',
  },
  {
    extension: '.vzdraw',
    appName: 'VZ Draw',
    subdomain: 'draw.vz.gay',
    mimeType: 'application/vnd.vzdesk.draw+zip',
    category: 'Visual, Diagram & 3D',
    summary: 'Kanvas ilustrasi vektor & bentuk bebas SVG portabel',
  },
  {
    extension: '.vzcraft',
    appName: 'VZ Craft',
    subdomain: 'craft.vz.gay',
    mimeType: 'application/vnd.vzdesk.craft+zip',
    category: 'Visual, Diagram & 3D',
    summary: 'Adegan pemodelan 3D parametrik, objek mesh & material',
  },
  {
    extension: '.vzdesign',
    appName: 'VZ Design',
    subdomain: 'design.vz.gay',
    mimeType: 'application/vnd.vzdesk.design+zip',
    category: 'Visual, Diagram & 3D',
    summary: 'Kanvas desain grafis multi-lapisan & aset visual',
  },
  {
    extension: '.vzmotion',
    appName: 'VZ Motion',
    subdomain: 'motion.vz.gay',
    mimeType: 'application/vnd.vzdesk.motion+zip',
    category: 'Visual, Diagram & 3D',
    summary: 'Linimasa animasi keyframe & properti gerak vektor',
  },

  // 03. Analitik & Kuantitatif (3)
  {
    extension: '.vzmath',
    appName: 'VZ Math',
    subdomain: 'math.vz.gay',
    mimeType: 'application/vnd.vzdesk.math+zip',
    category: 'Analitik & Kuantitatif',
    summary: 'Lembar kalkulasi simbolik, grafik fungsi & vektor 3D',
  },
  {
    extension: '.vzekon',
    appName: 'VZ Ekonometrics',
    subdomain: 'ekonometrics.vz.gay',
    mimeType: 'application/vnd.vzdesk.ekon+zip',
    category: 'Analitik & Kuantitatif',
    summary: 'Dataset deret waktu, model regresi OLS & diagnostik peramalan',
  },
  {
    extension: '.vzmetric',
    appName: 'VZ Metrics',
    subdomain: 'metrics.vz.gay',
    mimeType: 'application/vnd.vzdesk.metric+zip',
    category: 'Analitik & Kuantitatif',
    summary: 'Dasbor KPI, seri metrik & konfigurasi visualisasi analitik',
  },

  // 04. Komunikasi & Tim (3 · AES-256-GCM)
  {
    extension: '.vzchat',
    appName: 'VZ Chat',
    subdomain: 'chat.vz.gay',
    mimeType: 'application/vnd.vzdesk.chat+zip',
    category: 'Komunikasi & Tim',
    summary: 'Arsip saluran percakapan tim & riwayat pesan terstruktur',
    encryptedAtRest: true,
  },
  {
    extension: '.vzgroup',
    appName: 'VZ Groups',
    subdomain: 'groups.vz.gay',
    mimeType: 'application/vnd.vzdesk.group+zip',
    category: 'Komunikasi & Tim',
    summary: 'Direktori grup kolaborasi & daftar peran anggota SSO',
    encryptedAtRest: true,
  },
  {
    extension: '.vzcontact',
    appName: 'VZ Contacts',
    subdomain: 'contacts.vz.gay',
    mimeType: 'application/vnd.vzdesk.contact+zip',
    category: 'Komunikasi & Tim',
    summary: 'Buku alamat organisasi, email SSO & identitas kontak',
    encryptedAtRest: true,
  },

  // 05. Pintasan Cloud & Brankas Terenkripsi
  {
    extension: '.vzdesk',
    appName: 'VZ Desk Pintasan Cloud',
    subdomain: 'desk.vz.gay',
    mimeType: 'application/vnd.vzdesk.shortcut+json',
    category: 'Pintasan & Brankas',
    summary: 'Pintasan cloud universal yang mengarah ke subdomain aplikasi VZ Desk',
  },
  {
    extension: '.anf',
    appName: 'Brankas Terenkripsi .anf',
    subdomain: 'desk.vz.gay',
    mimeType: 'application/vnd.vzdesk.vault+anf',
    category: 'Pintasan & Brankas',
    summary: 'Brankas dokumen terenkripsi AES-256-GCM (PBKDF2-SHA256) ekosistem VZ Desk',
    encryptedAtRest: true,
  },
];

const VZ_DESK_BY_EXT = new Map<string, VzDeskFileSpec>(
  VZ_DESK_FILE_SPECS.map((spec) => [spec.extension, spec])
);

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MEDIA_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.opus', '.mp4', '.webm', '.mov']);
const STANDARD_DOC_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.odg',
  '.odf',
  '.rtf',
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.zip',
  '.vcf',
  '.ris',
  '.bib',
  '.obj',
  '.stl',
  '.ply',
  '.svg',
]);

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.msi',
  '.scr',
  '.com',
  '.vbs',
  '.ps1',
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.htm',
  '.xhtml',
  '.php',
  '.phtml',
  '.jar',
  '.dll',
  '.apk',
]);

export const MAX_EPHEMERAL_CHAT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export function extractFileExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) return '';
  return clean.slice(lastDot);
}

export function lookupVzDeskFileSpec(fileNameOrExt: string): VzDeskFileSpec | null {
  const ext = fileNameOrExt.startsWith('.')
    ? fileNameOrExt.toLowerCase()
    : extractFileExtension(fileNameOrExt);
  return VZ_DESK_BY_EXT.get(ext) || null;
}

export function sanitizeDownloadFilename(raw: string): string {
  const base = raw
    .replace(/[/\\]/g, '_')
    .replace(/[\u0000-\u001F\u007F<>:"|?*]/g, '_')
    .trim();
  const collapsed = base.replace(/\s+/g, ' ').slice(0, 140);
  return collapsed || 'berkas-sesi.bin';
}

export interface ChatFileValidationResult {
  valid: boolean;
  sanitizedName: string;
  extension: string;
  isImage: boolean;
  isMedia: boolean;
  vzDeskApp: VzDeskFileSpec | null;
  effectiveMimeType: string;
  reason?: string;
}

export function validateChatUploadFile(
  fileName: string,
  sizeBytes: number,
  declaredMimeType?: string,
  maxBytes: number = MAX_EPHEMERAL_CHAT_FILE_BYTES
): ChatFileValidationResult {
  const sanitizedName = sanitizeDownloadFilename(fileName);
  const extension = extractFileExtension(sanitizedName);
  const vzDeskApp = lookupVzDeskFileSpec(extension);
  const isImage = IMAGE_EXTENSIONS.has(extension);
  const isMedia = MEDIA_EXTENSIONS.has(extension);

  if (!extension || BLOCKED_EXTENSIONS.has(extension)) {
    return {
      valid: false,
      sanitizedName,
      extension,
      isImage: false,
      isMedia: false,
      vzDeskApp: null,
      effectiveMimeType: 'application/octet-stream',
      reason: `Ekstensi berkas (${extension || 'tanpa ekstensi'}) tidak diizinkan demi keamanan peserta ruang.`,
    };
  }

  const allowed = Boolean(vzDeskApp || isImage || isMedia || STANDARD_DOC_EXTENSIONS.has(extension));
  if (!allowed) {
    return {
      valid: false,
      sanitizedName,
      extension,
      isImage: false,
      isMedia: false,
      vzDeskApp: null,
      effectiveMimeType: 'application/octet-stream',
      reason: `Format ${extension} belum didukung. Gunakan gambar, media, dokumen umum, atau berkas VZ Desk (.vz* / .vzdesk / .anf).`,
    };
  }

  if (sizeBytes <= 0 || sizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      valid: false,
      sanitizedName,
      extension,
      isImage,
      isMedia,
      vzDeskApp,
      effectiveMimeType: vzDeskApp?.mimeType || declaredMimeType || 'application/octet-stream',
      reason:
        sizeBytes <= 0
          ? 'Berkas kosong tidak dapat diunggah.'
          : `Ukuran berkas melebihi batas sementara sesi (${maxMb} MB).`,
    };
  }

  return {
    valid: true,
    sanitizedName,
    extension,
    isImage,
    isMedia,
    vzDeskApp,
    effectiveMimeType: vzDeskApp?.mimeType || declaredMimeType || 'application/octet-stream',
  };
}

/**
 * Safely parses a .vzdesk cloud shortcut JSON payload and ONLY returns URLs pointing to https://*.vz.gay.
 * Blocks javascript:, data:, http:, and external domains.
 */
export function parseSafeVzDeskShortcutUrl(rawJson: string): string | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const candidate =
      (typeof parsed.url === 'string' && parsed.url) ||
      (typeof parsed.targetUrl === 'string' && parsed.targetUrl) ||
      (typeof parsed.shortcutUrl === 'string' && parsed.shortcutUrl) ||
      '';
    if (!candidate) return null;
    const u = new URL(candidate);
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host === 'vz.gay' || host.endsWith('.vz.gay')) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function buildChatFileAcceptAttribute(): string {
  const vzExts = VZ_DESK_FILE_SPECS.map((s) => s.extension);
  const std = [
    ...Array.from(IMAGE_EXTENSIONS),
    ...Array.from(MEDIA_EXTENSIONS),
    ...Array.from(STANDARD_DOC_EXTENSIONS),
  ];
  return [...vzExts, ...std].join(',');
}

export function formatFileSizeCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
