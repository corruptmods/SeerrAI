import type { AiFeature } from '@server/constants/features';
import { AI_FEATURES } from '@server/constants/features';
import { AiError, aiFeatureOn, remainingToday } from '@server/lib/ai';
import {
  chat,
  explainLog,
  pickForRoom,
  pickablePeople,
  recap,
  recapPosition,
  reviewDeletions,
  suggestionReasons,
  triageIssue,
} from '@server/lib/ai/features';
import type { CompletionImage } from '@server/lib/ai/providers';
import { AiProviderError, IMAGE_TYPES } from '@server/lib/ai/providers';
import { confirmFix } from '@server/lib/autofix/chat';
import { featureEnabled } from '@server/lib/features';
import { Permission } from '@server/lib/permissions';
import { watchedCached } from '@server/lib/watched';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';

/*
 * AI features. Every route checks its own switch (off globally, for this
 * person, or AI not set up) and the daily limit, through lib/ai.
 */
const aiRoutes = Router();

/**
 * Send a refusal: English message plus a code (and any values) the client
 * translates when it knows it.
 */
const refuse = (
  res: Response,
  status: number,
  message: string,
  code?: string,
  values?: Record<string, string | number>
) =>
  res.status(status).json({
    message,
    ...(code && { code }),
    ...(values && { values }),
  });

/** Wrap a handler so errors become refusals the client can show. */
const handle =
  (run: (req: Request) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    try {
      return res.status(200).json(await run(req));
    } catch (e) {
      if (e instanceof AiError) {
        return refuse(res, e.status, e.message, e.code, e.values);
      }
      if (e instanceof AiProviderError) {
        return refuse(res, e.status, e.message, e.code);
      }
      if (e instanceof z.ZodError) {
        const issue = e.issues[0];
        // The app's own requests can only fail validation on the attached
        // picture.
        return refuse(
          res,
          400,
          issue?.message ?? 'That request could not be read.',
          issue?.path[0] === 'image'
            ? issue.code === 'too_big'
              ? 'pictureTooBig'
              : 'picture'
            : undefined
        );
      }
      logger.error('AI feature failed', {
        label: 'AI',
        path: req.path,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
      return refuse(res, 500, 'Something went wrong.', 'failed');
    }
  };

/**
 * Checked before any work, so someone with the feature off, or a server with no
 * model, gets a plain refusal without wasted lookups.
 */
const need =
  (feature: AiFeature) => (req: Request, res: Response, next: NextFunction) =>
    aiFeatureOn(feature, req.user)
      ? next()
      : refuse(res, 403, 'This AI feature is turned off.', 'off');

/** This person's AI features and answers left today. */
aiRoutes.get(
  '/status',
  handle(async (req) => {
    // Read ahead what they watched, so AI Search has it to hand.
    if (req.user && featureEnabled('hideWatched', req.user)) {
      watchedCached(req.user);
    }
    return {
      features: Object.fromEntries(
        AI_FEATURES.map((feature) => [feature, aiFeatureOn(feature, req.user)])
      ),
      remaining: req.user ? await remainingToday(req.user) : 0,
    };
  })
);

/** Larger than any phone photo the app sends, which it shrinks first. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Magic bytes per image type, so a file is what it claims. */
const SIGNATURES: Record<CompletionImage['type'], (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) =>
    b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  'image/webp': (b) =>
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP',
  'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
};

const chatImage = z
  .object({
    type: z.enum(IMAGE_TYPES),
    data: z
      .string()
      .max(Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4, 'That picture is too big.')
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'That picture could not be read.'),
  })
  .refine(
    ({ type, data }) =>
      SIGNATURES[type](Buffer.from(data.slice(0, 32), 'base64')),
    'That picture could not be read.'
  );

// Earlier turns are only context, so long ones are truncated, not refused: a
// refusal would end the conversation for good, as every later message resends
// the same turns.
const chatBody = z.object({
  message: z.string().trim().max(500).default(''),
  image: chatImage.optional(),
  turns: z
    .array(
      z.object({
        ask: z.string().transform((a) => a.slice(0, 500)),
        reply: z
          .string()
          .optional()
          .transform((r) => r?.slice(0, 400)),
        offered: z.array(z.string().transform((o) => o.slice(0, 200))).max(10),
      })
    )
    .max(10)
    .default([]),
});

aiRoutes.post(
  '/chat',
  need('aiChat'),
  handle(async (req) => {
    const { message, turns, image } = chatBody.parse(req.body);
    if (!message && !image) {
      throw new AiError(
        'Ask something, or send a picture.',
        400,
        'askSomething'
      );
    }
    return chat(req.user!, message, turns, image);
  })
);

const fixBody = z.object({
  kind: z.enum([
    'broken',
    'wrongEpisode',
    'replaceSeason',
    'subtitles',
    'transcribe',
    'missing',
  ]),
  mediaId: z.number().int().positive(),
  albumId: z.number().int().positive().optional(),
  seasonNumber: z.number().int().min(0).max(500).optional(),
  episodeNumber: z.number().int().min(0).max(5000).optional(),
  seasons: z
    .union([
      z.literal('all'),
      z.array(z.number().int().min(0).max(500)).min(1).max(100),
    ])
    .optional(),
  language: z
    .string()
    .regex(/^[a-z]{2}$/)
    .optional(),
  all: z.boolean().optional(),
  redo: z.boolean().optional(),
  message: z.string().max(500).default(''),
});

/**
 * Apply a fix offered in chat, once the person has seen the title and
 * confirmed. No model call.
 */
aiRoutes.post(
  '/fix',
  need('aiChat'),
  handle(async (req) => confirmFix(req.user!, fixBody.parse(req.body)))
);

aiRoutes.get(
  '/reasons',
  need('aiReasons'),
  handle(async (req) =>
    suggestionReasons(
      req.user!,
      Math.max(1, Number(req.query.page) || 1),
      req.query.mediaType === 'movie' || req.query.mediaType === 'tv'
        ? req.query.mediaType
        : undefined
    )
  )
);

aiRoutes.get(
  '/pick/people',
  need('aiPicker'),
  handle(async (req) => pickablePeople(req.user!))
);

const pickBody = z.object({
  people: z.array(z.number().int().positive()).max(6).default([]),
  kind: z.enum(['movie', 'tv', 'any']).default('any'),
  mood: z.string().trim().max(150).optional(),
  availableOnly: z.boolean().default(true),
});

aiRoutes.post(
  '/pick',
  need('aiPicker'),
  handle(async (req) => pickForRoom(req.user!, pickBody.parse(req.body)))
);

/** Path id: anything else is refused, not looked up. */
const pathId = z.coerce.number().int().positive();

aiRoutes.get<{ tvId: string }>(
  '/recap/:tvId/position',
  need('aiRecap'),
  handle(async (req) => ({
    position: await recapPosition(req.user!, pathId.parse(req.params.tvId)),
  }))
);

const recapQuery = z.object({
  season: z.coerce.number().int().min(1).max(200),
  episode: z.coerce.number().int().min(1).max(2000),
});

aiRoutes.get<{ tvId: string }>(
  '/recap/:tvId',
  need('aiRecap'),
  handle(async (req) =>
    recap(req.user!, pathId.parse(req.params.tvId), recapQuery.parse(req.query))
  )
);

aiRoutes.post(
  '/deletion-review',
  isAuthenticated([Permission.MANAGE_REQUESTS, Permission.ADMIN], {
    type: 'or',
  }),
  need('aiDeletionReview'),
  handle(async (req) => reviewDeletions(req.user!))
);

aiRoutes.get<{ issueId: string }>(
  '/issue/:issueId',
  isAuthenticated([Permission.MANAGE_ISSUES, Permission.ADMIN], {
    type: 'or',
  }),
  need('aiIssueTriage'),
  handle(async (req) =>
    triageIssue(req.user!, pathId.parse(req.params.issueId))
  )
);

const logBody = z.object({
  label: z.string().max(100).optional(),
  level: z.string().max(20).optional(),
  // Long entries are truncated, not refused; only the start is sent anyway.
  message: z
    .string()
    .min(1)
    .transform((m) => m.slice(0, 2000)),
  data: z.unknown().optional(),
});

aiRoutes.post(
  '/explain-log',
  isAuthenticated(Permission.ADMIN),
  need('aiLogs'),
  handle(async (req) => explainLog(req.user!, logBody.parse(req.body)))
);

export default aiRoutes;
