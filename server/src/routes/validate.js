/**
 * Body validation middleware. Replaces req.body with the parsed result so
 * downstream handlers only ever see values that passed the schema — unknown
 * keys are stripped by zod rather than forwarded.
 */
export const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    return res.status(400).json({
      error: 'Invalid request.',
      details: result.error.issues.map((i) => ({
        field: i.path.join('.') || '(body)',
        message: i.message,
      })),
    });
  }
  req.body = result.data;
  return next();
};

export const validateQuery = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.query ?? {});
  if (!result.success) {
    return res.status(400).json({
      error: 'Invalid query parameters.',
      details: result.error.issues.map((i) => ({
        field: i.path.join('.') || '(query)',
        message: i.message,
      })),
    });
  }
  req.validatedQuery = result.data;
  return next();
};
