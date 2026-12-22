import { Router } from 'express';
import { requireAuth } from '../auth/index.js';
import { requirePermission } from '../auth/permissions.js';
import { resolveExamToken } from '../exam/watermark.js';

/**
 * Watermark verification: given a code read off a photograph (or scanned from
 * the QR on the exam screen), say which candidate's attempt it was issued for.
 *
 * Faculty-only, and a faculty member only gets an answer for a class they
 * teach -- the same boundary as every other roster-shaped route. An
 * administrator can resolve any code.
 */
export const examRouter = Router();

examRouter.get(
  '/verify/:token',
  requireAuth,
  requirePermission('view_class_progress'),
  async (req, res, next) => {
    try {
      const found = await resolveExamToken(req.params.token);
      // Deliberately the same answer for "no such code" and "not your class": a
      // faculty member must not be able to probe another cohort's codes.
      if (!found || (req.user.role !== 'admin' && found.instructorId !== req.user.id)) {
        return res.status(404).json({ error: 'No attempt matches that code in your classes.' });
      }
      const { instructorId, ...out } = found;
      return res.json(out);
    } catch (err) {
      return next(err);
    }
  },
);
