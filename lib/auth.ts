import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import { verifySignIn } from './signin'

// Each person signs in with their own admin_users account (see lib/signin.ts).
// The session carries only the user's id; their role and permissions are read
// fresh on every request (lib/rbac.ts), so changes apply immediately.
export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
  trustHost: true,
  providers: [
    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, request) {
        return verifySignIn(credentials?.email, credentials?.password, request.headers)
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.sub = user.id
      return token
    },
    session({ session, token }) {
      if (session.user && token.sub) session.user.id = token.sub
      return session
    },
  },
  pages: {
    signIn: '/admin/login',
  },
  session: { strategy: 'jwt' },
})
