import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  Emoji,
  Spectrum,
  type Content,
  type Message,
  type Space,
  type SpectrumInstance,
} from 'spectrum-ts';
import {
  effect as photonEffect,
  imessage,
  nativeContactCard,
  type IMessageMessage,
  type IMessageMessageEffect,
} from 'spectrum-ts/providers/imessage';
import type {
  AudioInput,
  ImageInput,
  MessageEffect,
  MessageService,
  Reaction,
} from '../claude/client.js';

const MEDIA_TTL_MS = 10 * 60 * 1000;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const DEDUPE_TTL_MS = 60 * 60 * 1000;
const MAX_DEDUPE_ENTRIES = 10_000;

interface CachedMedia {
  data: Buffer;
  mimeType: string;
  name: string;
  expiresAt: number;
}

const mediaCache = new Map<string, CachedMedia>();

export type PhotonReaction = Reaction;

export interface PhotonMessageContext {
  chatId: string;
  messageId: string;
  from: string;
  text: string;
  images: ImageInput[];
  audio: AudioInput[];
  incomingEffect?: MessageEffect;
  incomingReplyTo: boolean;
  service: MessageService;
  isGroupChat: boolean;
  participantNames: string[];
  chatName: string | null;
  receivingLine?: string;
  markAsRead(): Promise<void>;
  responding<T>(handler: () => Promise<T>): Promise<T>;
  sendMessage(text: string, effect?: MessageEffect, replyToIncoming?: boolean): Promise<void>;
  sendReaction(reaction: PhotonReaction): Promise<void>;
  renameGroupChat(displayName: string): Promise<void>;
  shareContactCard(): Promise<void>;
}

export interface PhotonAgent {
  stop(): Promise<void>;
}

export type PhotonMessageHandler = (context: PhotonMessageContext) => Promise<void>;

type PhotonIMessage = Message & IMessageMessage;

type IMessageSpace = Space & {
  id: string;
  phone?: string;
  type?: 'dm' | 'group';
};

type MediaContent = {
  type: 'attachment' | 'voice';
  id?: string;
  name?: string;
  mimeType: string;
  size?: number;
  read(): Promise<Buffer>;
};

interface NormalizedMessage {
  text: string;
  images: ImageInput[];
  audio: AudioInput[];
}

const EFFECT_ALIASES: Readonly<Record<string, IMessageMessageEffect>> = {
  confetti: imessage.effect.message.confetti,
  fireworks: imessage.effect.message.fireworks,
  lasers: imessage.effect.message.lasers,
  sparkles: imessage.effect.message.sparkles,
  celebration: imessage.effect.message.celebration,
  hearts: imessage.effect.message.heart,
  love: imessage.effect.message.heart,
  balloons: imessage.effect.message.balloons,
  happy_birthday: imessage.effect.message.celebration,
  echo: imessage.effect.message.echo,
  spotlight: imessage.effect.message.spotlight,
  slam: imessage.effect.message.slam,
  loud: imessage.effect.message.loud,
  gentle: imessage.effect.message.gentle,
  invisible_ink: imessage.effect.message.invisible,
};

const EXPRESSIVE_EFFECTS: Readonly<Record<string, MessageEffect>> = {
  'com.apple.messages.effect.CKConfettiEffect': { type: 'screen', name: 'confetti' },
  'com.apple.messages.effect.CKFireworksEffect': { type: 'screen', name: 'fireworks' },
  'com.apple.messages.effect.CKLasersEffect': { type: 'screen', name: 'lasers' },
  'com.apple.messages.effect.CKSparklesEffect': { type: 'screen', name: 'sparkles' },
  'com.apple.messages.effect.CKHappyBirthdayEffect': { type: 'screen', name: 'celebration' },
  'com.apple.messages.effect.CKHeartEffect': { type: 'screen', name: 'hearts' },
  'com.apple.messages.effect.CKBalloonEffect': { type: 'screen', name: 'balloons' },
  'com.apple.messages.effect.CKEchoEffect': { type: 'screen', name: 'echo' },
  'com.apple.messages.effect.CKSpotlightEffect': { type: 'screen', name: 'spotlight' },
  'com.apple.MobileSMS.expressivesend.impact': { type: 'bubble', name: 'slam' },
  'com.apple.MobileSMS.expressivesend.loud': { type: 'bubble', name: 'loud' },
  'com.apple.MobileSMS.expressivesend.gentle': { type: 'bubble', name: 'gentle' },
  'com.apple.MobileSMS.expressivesend.invisibleink': { type: 'bubble', name: 'invisible_ink' },
};

const REACTION_EMOJI: Readonly<Record<Exclude<Reaction['type'], 'custom'>, string>> = {
  love: Emoji.love,
  like: Emoji.like,
  dislike: Emoji.dislike,
  laugh: Emoji.laugh,
  emphasize: Emoji.emphasize,
  question: Emoji.question,
};

export function resolvePhotonEffect(name: string): IMessageMessageEffect | undefined {
  return EFFECT_ALIASES[name];
}

export function mapIncomingEffect(effectId?: string): MessageEffect | undefined {
  return effectId ? EXPRESSIVE_EFFECTS[effectId] : undefined;
}

export function reactionToEmoji(reaction: PhotonReaction): string {
  if (reaction.type === 'custom') {
    const emoji = reaction.emoji.trim();
    if (!emoji) throw new Error('Custom reaction emoji cannot be empty');
    return emoji;
  }
  return REACTION_EMOJI[reaction.type];
}

function parseList(value?: string): string[] {
  return value?.split(',').map(item => item.trim()).filter(Boolean) ?? [];
}

function pruneMedia(now = Date.now()): void {
  for (const [token, media] of mediaCache) {
    if (media.expiresAt <= now) mediaCache.delete(token);
  }
}

function cacheMedia(data: Buffer, mimeType: string, name: string): string {
  const baseUrl = process.env.PHOTON_MEDIA_BASE_URL || process.env.BASE_URL;
  if (!baseUrl) {
    throw new Error('BASE_URL or PHOTON_MEDIA_BASE_URL is required for Photon media');
  }

  pruneMedia();
  const token = randomUUID();
  mediaCache.set(token, {
    data,
    mimeType,
    name,
    expiresAt: Date.now() + MEDIA_TTL_MS,
  });

  return new URL(`/photon-media/${token}`, baseUrl).toString();
}

export function servePhotonMedia(req: Request, res: Response): void {
  pruneMedia();
  const media = mediaCache.get(req.params.token);
  if (!media) {
    res.status(404).json({ error: 'Media not found or expired' });
    return;
  }

  res.setHeader('Content-Type', media.mimeType);
  res.setHeader('Content-Length', String(media.data.byteLength));
  res.setHeader('Content-Disposition', `inline; filename="${media.name.replace(/["\\]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(media.data);
}

async function normalizeMedia(content: MediaContent, output: NormalizedMessage): Promise<void> {
  if (content.size !== undefined && content.size > MAX_MEDIA_BYTES) {
    console.warn(`[photon] Skipping oversized attachment ${content.name ?? content.id ?? 'unknown'} (${content.size} bytes)`);
    return;
  }

  try {
    const data = await content.read();
    if (data.byteLength > MAX_MEDIA_BYTES) {
      console.warn(`[photon] Skipping oversized attachment after download (${data.byteLength} bytes)`);
      return;
    }

    const url = cacheMedia(data, content.mimeType, content.name || 'attachment');
    const media = { url, mimeType: content.mimeType };
    if (content.type === 'voice' || content.mimeType.startsWith('audio/')) {
      output.audio.push(media);
    } else if (content.mimeType.startsWith('image/')) {
      output.images.push(media);
    }
  } catch (error) {
    console.error('[photon] Failed to read attachment:', error);
  }
}

async function normalizeContent(content: Content, output: NormalizedMessage): Promise<void> {
  const value = content as Content & Record<string, unknown>;

  switch (String(value.type)) {
    case 'text':
      output.text += `${output.text ? '\n' : ''}${String(value.text ?? '')}`;
      return;
    case 'markdown':
      output.text += `${output.text ? '\n' : ''}${String(value.markdown ?? value.text ?? '')}`;
      return;
    case 'richlink':
      output.text += `${output.text ? '\n' : ''}${String(value.url ?? '')}`;
      return;
    case 'attachment':
    case 'voice':
      await normalizeMedia(content as unknown as MediaContent, output);
      return;
    case 'group': {
      const items = Array.isArray(value.items) ? value.items : [];
      for (const item of items) {
        const child = item as Message;
        if (child?.content) await normalizeContent(child.content, output);
      }
      return;
    }
    case 'effect': {
      const inner = value.content as Content | undefined;
      if (inner) await normalizeContent(inner, output);
      return;
    }
    default:
      return;
  }
}

async function normalizeMessage(message: Message): Promise<NormalizedMessage> {
  const output: NormalizedMessage = { text: '', images: [], audio: [] };
  await normalizeContent(message.content, output);
  return { ...output, text: output.text.trim() };
}

function isIncomingReply(message: PhotonIMessage): boolean {
  const raw = message as PhotonIMessage & Record<string, unknown>;
  return Boolean(
    raw.replyToGuid ||
    raw.threadOriginatorGuid ||
    raw.parentMessageId ||
    raw.replyTo
  );
}

function serviceFor(message: PhotonIMessage): MessageService {
  const service = (message.sender as { service?: string } | undefined)?.service;
  return service === 'SMS' || service === 'RCS' ? service : 'iMessage';
}

function senderFor(message: PhotonIMessage): string | undefined {
  const sender = message.sender as { id?: string; address?: string } | undefined;
  return sender?.address || sender?.id;
}

function pruneDedupe(cache: Map<string, number>, now: number): void {
  for (const [id, seenAt] of cache) {
    if (now - seenAt > DEDUPE_TTL_MS) cache.delete(id);
  }
  while (cache.size > MAX_DEDUPE_ENTRIES) {
    const oldest = cache.keys().next().value as string | undefined;
    if (!oldest) break;
    cache.delete(oldest);
  }
}

function wrapEffect(text: string, messageEffect?: MessageEffect): string | ReturnType<typeof photonEffect> {
  if (!messageEffect) return text;
  const resolved = resolvePhotonEffect(messageEffect.name);
  if (!resolved) {
    throw new Error(`Unsupported Photon effect mapping: ${messageEffect.name}`);
  }
  return photonEffect(text, resolved);
}

export async function startPhotonAgent(onMessage: PhotonMessageHandler): Promise<PhotonAgent> {
  const projectId = process.env.PHOTON_PROJECT_ID;
  const projectSecret = process.env.PHOTON_PROJECT_SECRET;
  if (!projectId || !projectSecret) {
    throw new Error('PHOTON_PROJECT_ID and PHOTON_PROJECT_SECRET are required');
  }

  const allowedLines = parseList(process.env.PHOTON_AGENT_BOT_NUMBERS);
  const allowedSenders = parseList(process.env.ALLOWED_SENDERS);
  const ignoredSenders = parseList(process.env.IGNORED_SENDERS);
  const seenMessages = new Map<string, number>();

  const app: SpectrumInstance = await Spectrum({
    projectId,
    projectSecret,
    providers: [imessage.config()],
  });

  let stopped = false;
  const loop = (async () => {
    for await (const [baseSpace, baseMessage] of app.messages) {
      if (stopped) break;
      if (baseMessage.direction !== 'inbound' || baseMessage.platform !== 'imessage') continue;

      const message = baseMessage as PhotonIMessage;
      const space = baseSpace as IMessageSpace;
      const now = Date.now();
      pruneDedupe(seenMessages, now);
      if (seenMessages.has(message.id)) {
        console.log(`[photon] Skipping duplicate message ${message.id}`);
        continue;
      }
      seenMessages.set(message.id, now);

      const from = senderFor(message);
      if (!from) {
        console.warn(`[photon] Skipping message ${message.id} without sender identity`);
        continue;
      }
      if (message.direction === 'outbound') continue;
      if (allowedSenders.length > 0 && !allowedSenders.includes(from)) {
        console.log('[photon] Skipping sender not in ALLOWED_SENDERS');
        continue;
      }
      if (ignoredSenders.includes(from)) {
        console.log('[photon] Skipping ignored sender');
        continue;
      }
      if (allowedLines.length > 0 && (!space.phone || !allowedLines.includes(space.phone))) {
        console.log(`[photon] Skipping message for unconfigured line ${space.phone ?? 'unknown'}`);
        continue;
      }

      const normalized = await normalizeMessage(message);
      if (!normalized.text && normalized.images.length === 0 && normalized.audio.length === 0) {
        continue;
      }

      const isGroupChat = space.type === 'group';
      let participantNames: string[] = [from];
      let chatName: string | null = null;
      if (isGroupChat) {
        try {
          const members = await space.getMembers();
          participantNames = Array.from(new Set([
            from,
            ...members.map(member => member.id).filter(Boolean),
          ]));
        } catch (error) {
          console.warn('[photon] Could not load group members:', error);
        }
      }
      try {
        chatName = (await space.getDisplayName()) ?? null;
      } catch (error) {
        if (isGroupChat) console.warn('[photon] Could not load group name:', error);
      }

      const service = serviceFor(message);
      const expressiveSendStyleId = (message as PhotonIMessage & { expressiveSendStyleId?: string }).expressiveSendStyleId;
      const incomingEffect = mapIncomingEffect(expressiveSendStyleId);
      const incomingReplyTo = isIncomingReply(message);

      const context: PhotonMessageContext = {
        chatId: space.id,
        messageId: message.id,
        from,
        text: normalized.text,
        images: normalized.images,
        audio: normalized.audio,
        incomingEffect,
        incomingReplyTo,
        service,
        isGroupChat,
        participantNames,
        chatName,
        receivingLine: space.phone,
        markAsRead: () => message.read(),
        responding: handler => space.responding(handler),
        sendMessage: async (text, messageEffect, replyToIncoming = false) => {
          const content = service === 'iMessage' ? wrapEffect(text, messageEffect) : text;
          if (replyToIncoming) {
            await message.reply(content);
          } else {
            await space.send(content);
          }
        },
        sendReaction: async reaction => {
          if (service === 'SMS') return;
          await message.react(reactionToEmoji(reaction));
        },
        renameGroupChat: async displayName => {
          if (!isGroupChat) return;
          const name = displayName.trim();
          if (!name) throw new Error('Group chat name cannot be empty');
          await space.rename(name);
        },
        shareContactCard: async () => {
          if (service !== 'iMessage') return;
          await space.send(nativeContactCard());
        },
      };

      try {
        await onMessage(context);
      } catch (error) {
        console.error('[photon] Error handling message:', error);
      }
    }
  })();

  loop.catch(error => {
    if (!stopped) console.error('[photon] Message stream stopped unexpectedly:', error);
  });

  return {
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      await app.stop();
      await loop.catch(() => undefined);
    },
  };
}
