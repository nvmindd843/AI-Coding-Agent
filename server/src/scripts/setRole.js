/**
 * Grant or revoke a role: student, instructor (Faculty/Mentor), or admin.
 *
 *   npm --prefix server run set-role -- teacher@college.edu instructor
 *   npm --prefix server run set-role -- teacher@college.edu student
 *   npm --prefix server run set-role -- root@college.edu admin
 *
 * This is a command-line tool on purpose. An instructor can see the progress
 * and submissions of every student in their classes, and an admin can edit
 * or reset the password of any account on the platform, so the ability to
 * become either must not be reachable over HTTP — if it were, any student
 * could promote themselves. Running this requires shell access to the
 * machine hosting the database, which is the right bar for that decision.
 *
 * This is the ONLY way to create the first admin account. Once at least one
 * exists, further role changes (including granting more admins) can be done
 * from the admin area in the app itself — see server/src/routes/admin.js.
 */
import { db, initDb, logActivity } from '../db/index.js';
import { ROLES } from '../auth/index.js';

const [email, role] = process.argv.slice(2);

if (!email || !role) {
  console.error('Usage: npm --prefix server run set-role -- <email> <student|instructor|admin>');
  process.exit(2);
}

if (!ROLES.includes(role)) {
  console.error(`Unknown role "${role}". Expected one of: ${ROLES.join(', ')}.`);
  process.exit(2);
}

await initDb();

try {
  const normalised = email.trim().toLowerCase();
  const user = await db.get('SELECT id, email, display_name, role FROM users WHERE email = ?', normalised);

  if (!user) {
    console.error(`No account found for ${normalised}. The person must register in the app first.`);
    process.exitCode = 1;
  } else if (user.role === role) {
    console.log(`${user.display_name} <${user.email}> is already ${role}. Nothing changed.`);
  } else {
    await db.run('UPDATE users SET role = ? WHERE id = ?', role, user.id);
    await logActivity(user.id, 'auth.role_changed', { from: user.role, to: role });

    console.log(`${user.display_name} <${user.email}>: ${user.role} -> ${role}`);

    if (role === 'student') {
      const owned = (await db.get('SELECT COUNT(*) AS n FROM classes WHERE instructor_id = ?', user.id)).n;
      if (owned) {
        console.log(
          `Note: they still own ${owned} class(es). Those classes are kept, but their dashboards are no longer reachable until the role is restored.`,
        );
      }
    }
  }
} finally {
  await db.close();
}
