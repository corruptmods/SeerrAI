import { SECRET_PREFIX, holdsSealedValue } from '@server/lib/secrets';
import type { NextFunction, Request, Response } from 'express';

/**
 * Refuses a request whose body holds a value starting with `enc:v1:`, the
 * way stored secrets are written: one saved as a setting or token would read
 * as a secret no key opens.
 */
export const refuseSealedValues = (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  if (req.method !== 'GET' && holdsSealedValue(req.body)) {
    return next({
      status: 400,
      message: `A value can't start with ${SECRET_PREFIX}`,
    });
  }
  return next();
};
