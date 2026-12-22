/**
 * Role-based access control: one table says what each role may do, and the
 * server and client both read it (the client receives the caller's list in
 * every user payload). Roles are not a ladder -- a student's tools (practice,
 * goals) are deliberately NOT part of the faculty or admin
 * experience, which exist to oversee learners, not to compete with them.
 */
export const PERMISSIONS = Object.freeze({
  student: [
    'practice',          // solve problems, run and submit code
    'learn',             // learning path and understanding checks
    'view_own_progress', // own dashboard, submissions, performance
    'join_class',        // enrol in a class with a code
    'goals',             // streaks, badges, study plan, leaderboard opt-in
  ],
  instructor: [
    'manage_own_classes',    // create classes, attach problems, roster, gradebook
    'view_class_progress',   // progress of students in their own classes
    'author_problems',       // write and publish problems
    'preview_problems',      // open a problem to try it
    'proctor_live',          // watch and record exams in their own classes
  ],
  admin: [
    'manage_own_classes',
    'view_class_progress',
    'author_problems',
    'preview_problems',
    'proctor_live',
    'manage_users',          // create/edit/delete accounts, credentials, 2FA reset
    'view_all_progress',     // every student, every class
    'manage_all_classes',    // rename, reassign, delete any class
    'manage_problems',       // visibility/deletion of any authored problem
    'platform_settings',     // sign-up gate, backups, health
    'view_audit_log',
  ],
});

export const permissionsFor = (role) => PERMISSIONS[role] ?? [];
export const can = (role, permission) => permissionsFor(role).includes(permission);

/** Express middleware: require ONE of the given permissions. */
export function requirePermission(...needed) {
  return (req, res, next) => {
    if (needed.some((p) => can(req.user?.role, p))) return next();
    const audience = {
      goals: 'students', practice: 'students', learn: 'students',
      manage_own_classes: 'faculty', view_class_progress: 'faculty',
    }[needed[0]] ?? 'accounts with the right role';
    return res.status(403).json({ error: `This area is for ${audience}.` });
  };
}
