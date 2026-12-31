import bcrypt from 'bcrypt'

const saltRounds = 10

// Native bcrypt runs the expensive password work in libuv's worker pool instead
// of occupying the Node.js event-loop thread. Keep the hash format compatible
// with the existing bcryptjs rows, so no password migration is required.
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, saltRounds)
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}