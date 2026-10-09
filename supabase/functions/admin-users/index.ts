// admin-users — Administrator-only user management.
//
// The caller's JWT is verified and their profile must be an ACTIVE admin.
// Privileged operations (creating auth users, changing roles, banning) use the
// service role, which exists only here on the server.
//
// Actions: create | update | set_active | reset_password

import { serviceClient, userClient } from '../_shared/clients.ts';
import { HttpError, json, readJson, serve } from '../_shared/http.ts';

type Role = 'admin' | 'operator';

type Body =
  | {
      action: 'create';
      email: string;
      password: string;
      username: string;
      full_name?: string;
      contact_number?: string;
      role: Role;
    }
  | {
      action: 'update';
      user_id: string;
      username?: string;
      full_name?: string | null;
      contact_number?: string | null;
      role?: Role;
    }
  | { action: 'set_active'; user_id: string; is_active: boolean }
  | { action: 'reset_password'; user_id: string; password: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,40}$/;
const PHONE_RE = /^(\+63|0)9\d{9}$/;

function assertPassword(pw: string) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
}
function assertRole(role: unknown): asserts role is Role {
  if (role !== 'admin' && role !== 'operator') throw new HttpError(400, 'Role must be admin or operator');
}
function assertPhone(phone: string | null | undefined) {
  if (phone && !PHONE_RE.test(phone.replace(/[\s-]/g, ''))) {
    throw new HttpError(400, 'Contact number must be a PH mobile number (09XXXXXXXXX)');
  }
}

serve(async (req) => {
  const auth = req.headers.get('Authorization');
  if (!auth) throw new HttpError(401, 'Sign in required');

  const { data: userData, error: userErr } = await userClient(auth).auth.getUser();
  if (userErr || !userData.user) throw new HttpError(401, 'Invalid session');
  const callerId = userData.user.id;

  const db = serviceClient();
  const { data: caller } = await db.from('profiles').select('role, is_active').eq('id', callerId).single();
  if (!caller || caller.role !== 'admin' || !caller.is_active) {
    throw new HttpError(403, 'Administrator access required');
  }

  const body = await readJson<Body>(req);

  switch (body.action) {
    case 'create': {
      const email = (body.email ?? '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address');
      if (!USERNAME_RE.test(body.username ?? '')) {
        throw new HttpError(400, 'Username must be 3–40 letters, numbers, dots, dashes or underscores');
      }
      assertPassword(body.password);
      assertRole(body.role);
      assertPhone(body.contact_number);

      const { data: taken } = await db.from('profiles').select('id').eq('username', body.username).maybeSingle();
      if (taken) throw new HttpError(409, 'That username is already taken');

      const { data, error } = await db.auth.admin.createUser({
        email,
        password: body.password,
        email_confirm: true,
        user_metadata: {
          username: body.username,
          full_name: body.full_name ?? null,
          contact_number: body.contact_number ?? null,
        },
        app_metadata: { role: body.role },
      });
      if (error) throw new HttpError(400, error.message);

      const { data: profile } = await db.from('profiles').select('*').eq('id', data.user.id).single();
      return json({ profile }, 201);
    }

    case 'update': {
      const patch: Record<string, unknown> = {};
      if (body.username !== undefined) {
        if (!USERNAME_RE.test(body.username)) throw new HttpError(400, 'Invalid username');
        patch.username = body.username;
      }
      if (body.full_name !== undefined) patch.full_name = body.full_name;
      if (body.contact_number !== undefined) {
        assertPhone(body.contact_number);
        patch.contact_number = body.contact_number;
      }
      if (body.role !== undefined) {
        assertRole(body.role);
        if (body.user_id === callerId && body.role !== 'admin') {
          throw new HttpError(400, 'You cannot remove your own administrator role');
        }
        patch.role = body.role;
      }
      if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to update');

      // The profile is what RLS checks (is_admin), so it is saved first; a rejected
      // username then leaves the auth role untouched instead of half-applied.
      const { data, error } = await db.from('profiles').update(patch).eq('id', body.user_id).select('*').single();
      if (error) throw new HttpError(400, error.code === '23505' ? 'That username is already taken' : error.message);
      if (body.role !== undefined) {
        const { error: roleErr } = await db.auth.admin.updateUserById(body.user_id, { app_metadata: { role: body.role } });
        if (roleErr) throw new HttpError(500, `Role saved, but the login token could not be updated: ${roleErr.message}`);
      }
      return json({ profile: data });
    }

    case 'set_active': {
      if (body.user_id === callerId) throw new HttpError(400, 'You cannot deactivate your own account');
      // Ban at the auth level too, so a deactivated user cannot sign in or refresh a session.
      const { error: banErr } = await db.auth.admin.updateUserById(body.user_id, {
        ban_duration: body.is_active ? 'none' : '876000h',
      });
      if (banErr) throw new HttpError(400, banErr.message);
      const { data, error } = await db
        .from('profiles')
        .update({ is_active: body.is_active })
        .eq('id', body.user_id)
        .select('*')
        .single();
      if (error) throw new HttpError(400, error.message);
      if (!body.is_active) await db.from('push_tokens').delete().eq('user_id', body.user_id);
      return json({ profile: data });
    }

    case 'reset_password': {
      assertPassword(body.password);
      const { error } = await db.auth.admin.updateUserById(body.user_id, { password: body.password });
      if (error) throw new HttpError(400, error.message);
      return json({ ok: true });
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
