const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseDeepLink, findDeepLink, linkURL } = require('../electron/deep-link.cjs')

const TOKEN = 'Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy' // 43자, 서버 토큰 모양

test('accepts the password reset link, with or without a trailing slash', () => {
  assert.equal(parseDeepLink(`posegood://password-reset?token=${TOKEN}`), `password-reset?token=${TOKEN}`)
  assert.equal(parseDeepLink(`posegood://password-reset/?token=${TOKEN}`), `password-reset?token=${TOKEN}`)
})

test('rejects other schemes, routes, extra parts and bad tokens', () => {
  for (const value of [
    `https://app.posegood.site/#password-reset?token=${TOKEN}`,
    `posegood://verify-email?token=${TOKEN}`,
    `posegood://password-reset/x?token=${TOKEN}`,
    `posegood://user:pw@password-reset?token=${TOKEN}`,
    `posegood://password-reset?token=${TOKEN}#x`,
    `posegood://password-reset?token=${TOKEN}&next=https://evil.example`,
    `posegood://password-reset?token=${TOKEN}&token=${TOKEN}`,
    'posegood://password-reset?token=short',
    `posegood://password-reset?token=${TOKEN}%22onload`,
    'posegood://password-reset',
    `posegood://password-reset?token=${'a'.repeat(600)}`,
    '--launched-at-login', '', null, 42,
  ]) assert.equal(parseDeepLink(value), null, String(value))
})

test('finds the last valid link among launch arguments', () => {
  assert.equal(findDeepLink(['C:\\PoseGood.exe', '--launched-at-login']), null)
  assert.equal(findDeepLink(['C:\\PoseGood.exe', '--allow-file-access', `posegood://password-reset?token=${TOKEN}`]),
    `password-reset?token=${TOKEN}`)
  assert.equal(findDeepLink(undefined), null)
})

test('puts the fragment on the app address', () => {
  assert.equal(linkURL('https://app.posegood.site/', `password-reset?token=${TOKEN}`),
    `https://app.posegood.site/#password-reset?token=${TOKEN}`)
  assert.equal(linkURL('https://app.posegood.site/#old', 'password-reset?token=x'),
    'https://app.posegood.site/#password-reset?token=x')
})
