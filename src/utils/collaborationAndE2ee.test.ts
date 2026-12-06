import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canUserExportChat,
  canUserSeeChatMessage,
  getCastPermissions,
  getRoomPermissions,
  ROOM_REACTION_EMOJIS,
} from './rolesAndPermissions';
import {
  parseSafeVzDeskShortcutUrl,
  validateChatUploadFile,
  VZ_DESK_FILE_SPECS,
} from './vzDeskCatalog';
import {
  BB_PIN_COMBINATIONS,
  evaluateTalkIdCreation,
  evaluateTalkIdReuse,
  generateTalkIdCode,
  MAX_ACTIVE_TALK_IDS_PER_ACCOUNT,
  matchesUnifiedAllowlist,
  normalizeTalkIdCode,
  parseUnifiedAllowlistEntries,
  ZANGI_NUMBER_COMBINATIONS,
} from './talkIdPolicy';
import { evaluateLinkAccess } from './accessPolicy';
import {
  buildZipArchive,
  computeCrc32,
  formatChatTranscriptCsv,
  formatChatTranscriptJson,
  formatChatTranscriptTxt,
} from './chatExportAndZip';
import {
  computePeerSecurityFingerprint,
  computeRoomSecurityFingerprint,
  decryptBytesAesGcm,
  decryptTextAesGcm,
  deriveSharedAesGcmKey,
  encryptBytesAesGcm,
  encryptTextAesGcm,
  generateEcdhSessionKeyPair,
  generateRoomAesGcmKey,
} from './e2eeCrypto';

describe('rolesAndPermissions (Host, Moderator, Collaborator)', () => {
  it('separates Moderator (moderation) and Collaborator (content/presenter) permissions in Room', () => {
    const host = getRoomPermissions('host');
    const mod = getRoomPermissions('moderator');
    const collab = getRoomPermissions('collaborator');
    const part = getRoomPermissions('participant');

    assert.equal(host.canAssignRoles, true);
    assert.equal(mod.canAssignRoles, false);
    assert.equal(mod.canManageWaitingRoom, true);
    assert.equal(mod.canModerateChat, true);
    assert.equal(mod.canCreatePollQuiz, false);
    assert.equal(mod.canUseAdminChat, true);

    assert.equal(collab.canCreatePollQuiz, true);
    assert.equal(collab.canRecordSession, true);
    assert.equal(collab.canManageWaitingRoom, false);
    assert.equal(collab.canUseAdminChat, true);

    assert.equal(part.canUseAdminChat, false);
    assert.equal(part.canCreatePollQuiz, false);
    assert.equal(part.canManageWaitingRoom, false);
    assert.ok(ROOM_REACTION_EMOJIS.length >= 10);
  });

  it('enforces Cast permissions for Moderator and Collaborator', () => {
    const mod = getCastPermissions('moderator');
    const collab = getCastPermissions('collaborator');
    const listener = getCastPermissions('listener');

    assert.equal(mod.canManageHandQueue, true);
    assert.equal(mod.canModerateChat, true);
    assert.equal(mod.canRecordLive, false);

    assert.equal(collab.canRecordLive, true);
    assert.equal(collab.canSpeakOnStage, true);
    assert.equal(collab.canManageHandQueue, false);

    assert.equal(listener.canSpeakOnStage, false);
  });

  it('strictly filters scoped chat messages and export permissions', () => {
    const adminMsg = { scope: 'admins' as const, senderId: 'u-host' };
    const dmMsg = { scope: 'dm' as const, senderId: 'u-alice', targetId: 'u-bob' };

    assert.equal(canUserSeeChatMessage(adminMsg, 'u-mod', 'moderator'), true);
    assert.equal(canUserSeeChatMessage(adminMsg, 'u-collab', 'collaborator'), true);
    assert.equal(canUserSeeChatMessage(adminMsg, 'u-guest', 'participant'), false);

    assert.equal(canUserSeeChatMessage(dmMsg, 'u-alice', 'participant'), true);
    assert.equal(canUserSeeChatMessage(dmMsg, 'u-bob', 'participant'), true);
    assert.equal(canUserSeeChatMessage(dmMsg, 'u-host', 'host'), false);

    assert.equal(canUserExportChat('host', 'host_only'), true);
    assert.equal(canUserExportChat('moderator', 'host_only'), false);
    assert.equal(canUserExportChat('moderator', 'admins_only'), true);
    assert.equal(canUserExportChat('participant', 'admins_only'), false);
    assert.equal(canUserExportChat('participant', 'everyone'), true);
  });
});

describe('vzDeskCatalog (17 native .vz* + .vzdesk + .anf)', () => {
  it('registers all 17 VZ Desk apps plus .vzdesk and .anf', () => {
    assert.equal(VZ_DESK_FILE_SPECS.length, 19);
    const docCheck = validateChatUploadFile('Laporan_Q4.vzdoc', 4096);
    assert.equal(docCheck.valid, true);
    assert.equal(docCheck.vzDeskApp?.subdomain, 'docs.vz.gay');

    const vaultCheck = validateChatUploadFile('rahasia.anf', 1024);
    assert.equal(vaultCheck.valid, true);
    assert.equal(vaultCheck.vzDeskApp?.encryptedAtRest, true);

    const shortcutCheck = validateChatUploadFile('Rencana.vzdesk', 512);
    assert.equal(shortcutCheck.valid, true);
    assert.equal(shortcutCheck.vzDeskApp?.extension, '.vzdesk');
  });

  it('blocks executable/HTML uploads and validates .vzdesk shortcut domains safely', () => {
    assert.equal(validateChatUploadFile('malware.exe', 1024).valid, false);
    assert.equal(validateChatUploadFile('xss.html', 1024).valid, false);
    assert.equal(validateChatUploadFile('shell.php', 1024).valid, false);

    assert.equal(
      parseSafeVzDeskShortcutUrl(JSON.stringify({ url: 'https://sheets.vz.gay/?doc=abc123' })),
      'https://sheets.vz.gay/?doc=abc123'
    );
    assert.equal(parseSafeVzDeskShortcutUrl(JSON.stringify({ url: 'javascript:alert(1)' })), null);
    assert.equal(parseSafeVzDeskShortcutUrl(JSON.stringify({ url: 'https://evil.example/?doc=1' })), null);
  });
});

describe('talkIdPolicy (5 concurrent active IDs, tombstone, unified Room allowlist)', () => {
  it('generates valid BB PIN and Zangi Number formats with large combinatorial keyspace', () => {
    assert.equal(BB_PIN_COMBINATIONS, Math.pow(32, 8));
    assert.equal(ZANGI_NUMBER_COMBINATIONS, 8_000_000_000);

    for (let i = 0; i < 20; i++) {
      const bb = generateTalkIdCode('bb_pin');
      assert.match(bb, /^VZ-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
      assert.equal(normalizeTalkIdCode(bb.toLowerCase().replace(/-/g, '')), bb);

      const zangi = generateTalkIdCode('zangi_number');
      assert.match(zangi, /^[2-9]\d{2}-\d{3}-\d{4}$/);
      assert.equal(normalizeTalkIdCode(zangi.replace(/-/g, ' ')), zangi);
    }
  });

  it('enforces max 5 concurrent active Talk IDs per SSO account and strict Tombstone ownership', () => {
    const fiveActive = Array.from({ length: MAX_ACTIVE_TALK_IDS_PER_ACCOUNT }, () => ({
      status: 'active' as const,
    }));
    assert.equal(evaluateTalkIdCreation(fiveActive).allowed, false);
    assert.equal(evaluateTalkIdCreation(fiveActive.slice(0, 4)).allowed, true);

    const revoked = { ownerSub: 'auth0|owner-1', status: 'revoked' as const };
    // Non-owner can NEVER reclaim a tombstoned Talk ID
    assert.equal(evaluateTalkIdReuse(revoked, 'auth0|attacker', 0).allowed, false);
    // Original owner can reuse if below 5 active slots
    assert.equal(evaluateTalkIdReuse(revoked, 'auth0|owner-1', 4).allowed, true);
    // Original owner blocked from reusing if already holding 5 active IDs
    assert.equal(evaluateTalkIdReuse(revoked, 'auth0|owner-1', 5).allowed, false);
  });

  it('allows entering a private VZ Room allowlist using any of the user active VZ Talk IDs without exposing email', () => {
    const allowlist = parseUnifiedAllowlistEntries(
      'alice@vz.gay, VZ-8A4F-9C2E\n748 291 6034, invalid-entry'
    );
    assert.deepEqual(allowlist, ['alice@vz.gay', 'VZ-8A4F-9C2E', '748-291-6034']);

    const byTalkId = matchesUnifiedAllowlist(allowlist, 'private-hidden@gmail.com', [
      'VZ-2222-3333',
      '748-291-6034',
    ]);
    assert.equal(byTalkId.matched, true);
    assert.equal(byTalkId.matchedBy, 'talk_id');
    assert.equal(byTalkId.matchedValue, '748-291-6034');

    const decision = evaluateLinkAccess(
      {
        service: 'room',
        visibility: 'private',
        accessMode: 'allowlist',
        hasPin: false,
        waitingRoomEnabled: false,
        allowedEmails: allowlist,
        isActive: true,
        expiresAt: null,
      },
      {
        isAuthenticated: true,
        userEmail: 'never-shared@gmail.com',
        userActiveTalkIds: ['VZ-8A4F-9C2E'],
      }
    );
    assert.equal(decision.allowed, true);
    assert.equal(decision.matchedAllowlistBy, 'talk_id');
    assert.equal(decision.matchedAllowlistValue, 'VZ-8A4F-9C2E');
  });
});

describe('chatExportAndZip (TXT, JSON, CSV formula defense, PKZIP)', () => {
  it('neutralizes CSV formula injection and builds a valid PKZIP archive', () => {
    const meta = {
      roomSlug: 'rapat-tim',
      roomTitle: 'Rapat Tim VZ',
      exportedBy: 'Host',
      exportedAtIso: '2026-12-05T10:00:00Z',
      e2eeEnabled: true,
    };
    const msgs = [
      {
        id: 'm1',
        senderId: 'u1',
        senderName: 'Budi',
        senderRole: 'host' as const,
        scope: 'everyone' as const,
        text: '=CMD|calc!A0',
        timestamp: '10:01',
      },
    ];

    const txt = formatChatTranscriptTxt(meta, msgs);
    assert.ok(txt.includes('Rapat Tim VZ'));

    const json = JSON.parse(formatChatTranscriptJson(meta, msgs)) as { messages: Array<{ text: string }> };
    assert.equal(json.messages[0].text, '=CMD|calc!A0');

    const csv = formatChatTranscriptCsv(meta, msgs);
    assert.ok(csv.includes('"\'=CMD|calc!A0"'));

    const payload = new TextEncoder().encode('Halo VZ Desk!');
    assert.equal(computeCrc32(new TextEncoder().encode('123456789')), 0xcbf43926);
    const zip = buildZipArchive([
      { name: 'transkrip.txt', data: new TextEncoder().encode(txt) },
      { name: 'media/catatan.vzdoc', data: payload },
    ]);
    // Verify PK local header signature (0x04034b50) and EOCD signature near end
    assert.equal(zip[0], 0x50);
    assert.equal(zip[1], 0x4b);
    assert.equal(zip[2], 0x03);
    assert.equal(zip[3], 0x04);
    const eocdOffset = zip.length - 22;
    assert.equal(zip[eocdOffset], 0x50);
    assert.equal(zip[eocdOffset + 1], 0x4b);
    assert.equal(zip[eocdOffset + 2], 0x05);
    assert.equal(zip[eocdOffset + 3], 0x06);
  });
});

describe('e2eeCrypto (ECDH P-256, Zoom 40-digit Security Code, AES-256-GCM)', () => {
  it('derives identical Zoom security codes and decrypts AES-256-GCM text & binary attachments across peers', async () => {
    const alice = await generateEcdhSessionKeyPair();
    const bob = await generateEcdhSessionKeyPair();

    const aliceKey = await deriveSharedAesGcmKey(alice.keyPair.privateKey, bob.publicJwk, 'talk-session-1');
    const bobKey = await deriveSharedAesGcmKey(bob.keyPair.privateKey, alice.publicJwk, 'talk-session-1');

    const fpAlice = await computePeerSecurityFingerprint(alice.publicJwk, bob.publicJwk, 'talk-session-1');
    const fpBob = await computePeerSecurityFingerprint(bob.publicJwk, alice.publicJwk, 'talk-session-1');

    assert.equal(fpAlice.digitsBlocks.length, 8);
    assert.equal(fpAlice.formattedCode, fpBob.formattedCode);
    assert.deepEqual(fpAlice.sasSymbols, fpBob.sasSymbols);

    const enc = await encryptTextAesGcm(aliceKey, 'Panggilan rahasia VZ Talk');
    assert.notEqual(enc.ciphertextBase64, 'Panggilan rahasia VZ Talk');
    const dec = await decryptTextAesGcm(bobKey, enc.ciphertextBase64, enc.ivBase64);
    assert.equal(dec, 'Panggilan rahasia VZ Talk');

    // Room E2EE key & binary attachment round-trip
    const room = await generateRoomAesGcmKey();
    const roomFp = await computeRoomSecurityFingerprint(room.rawBase64, 'rapat-rahasia');
    assert.equal(roomFp.digitsBlocks.length, 8);

    const bin = new Uint8Array([1, 2, 3, 4, 5, 250, 251]);
    const encBin = await encryptBytesAesGcm(room.key, bin);
    const decBin = await decryptBytesAesGcm(room.key, encBin.ciphertext, encBin.ivBase64);
    assert.deepEqual(Array.from(decBin), Array.from(bin));
  });
});
