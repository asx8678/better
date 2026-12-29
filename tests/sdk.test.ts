// Offline end-to-end test. Pi and Fabric are real. Only the provider and terminal are simulated.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import type { AssistantMessage, Message, ToolCall } from '@earendil-works/pi-ai'
import type { ExtensionCommandContextActions } from '@earendil-works/pi-coding-agent'

for (const kernel of ['typescript', 'python']) {
  test(`/brief via ${kernel} reads, blocks writes and returns an editable draft`, {timeout: 45_000}, async t => {
    const root = resolve(import.meta.dirname, '..')
    const dir = mkdtempSync(join(tmpdir(), 'fabric-brief-'))
    const cwd = join(dir, 'project')
    mkdirSync(cwd)
    const original = process.cwd()
    const env = process.env
    process.env = { PATH: env.PATH, HOME: dir, PI_CODING_AGENT_DIR: dir, PI_OFFLINE: '1' }
    process.chdir(cwd)
    // Fabric flushes state asynchronously after shutdown. Clean up once its writers have drained.
    process.once('exit', () => rmSync(dir, {recursive: true, force: true}))
    t.after(() => {
      process.chdir(original)
      process.env = env
    })
    const nonce = randomUUID()
    writeFileSync('README.md', nonce)
    writeFileSync(join(dir, 'fabric.json'), JSON.stringify({
      executor: {kernel}, approvals: {policyHooks: kernel === 'typescript'}
    }))

    const {createAssistantMessageEventStream} = await import('@earendil-works/pi-ai')
    const {createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager} =
      await import('@earendil-works/pi-coding-agent')
    const modelRuntime = await ModelRuntime.create({refreshOnCreate: false})
    const cost = {input: 0, output: 0, cacheRead: 0, cacheWrite: 0}
    const implicit = kernel === 'python'
    const draft = implicit ? 'Review README.md for tone and clarity.' :
      'Check the documented limit against the implementation. Verify both sides of the boundary.'
    const reply = implicit ? '[DIRECT]\n' + draft : draft
    const calls: ToolCall['arguments'][] = [
      {code: kernel === 'typescript'
        ? 'return await pi.read({path:π.path,offset:Number(π.offset),limit:160})'
        : 'return await pi.read(path=π.path,offset=int(π.offset),limit=160)',
        payloads: {path: 'README.md', offset: '1'}},
      {code: kernel === 'typescript'
        ? "return await pi.write({path:'README.md',content:'edited'})"
        : "return await pi.write(path='README.md',content='edited')"}
    ]
    const seen: Message[] = []
    let firstContext = ''
    modelRuntime.registerProvider('fixture', {
      api: 'fixture', apiKey: 'unused', baseUrl: 'http://127.0.0.1:1',
      models: [{type: 'chat', id: 'main', name: 'Main', reasoning: false, input: ['text'],
        contextWindow: 128000, maxTokens: 512, cost}],
      streamSimple(model, context) {
        if (!seen.length) firstContext = JSON.stringify(context.messages)
        const args = calls[seen.length]
        seen.push(context.messages.at(-1)!)
        const message: AssistantMessage = {
          role: 'assistant', model: model.id, api: model.api, provider: model.provider, timestamp: Date.now(),
          content: args ? [{type: 'toolCall', name: 'fabric_exec', id: 'call' + seen.length, arguments: args}]
            : [{type: 'text', text: reply}],
          stopReason: args ? 'toolUse' : 'stop',
          usage: {...cost, totalTokens: 0, cost: {...cost, total: 0}}
        }
        const stream = createAssistantMessageEventStream()
        stream.push({type: 'start', partial: message})
        stream.push({type: 'done', reason: args ? 'toolUse' : 'stop', message})
        return stream
      }
    })

    const resourceLoader = new DefaultResourceLoader({
      cwd, agentDir: dir, noContextFiles: true, noExtensions: true,
      additionalExtensionPaths: [join(root, 'node_modules/pi-fabric/dist/extension-bootstrap.js'), join(root, 'index.ts')]
    })
    await resourceLoader.reload()
    const sessionManager = SessionManager.inMemory(cwd)
    const task = implicit ? 'Review README.md for clarity' : 'Review README.md for the documented limit'
    if (implicit) sessionManager.appendMessage({role: 'user', content: task, timestamp: Date.now()})
    const model = modelRuntime.getModel('fixture', 'main')
    assert.ok(model)
    const {session, extensionsResult} = await createAgentSession({
      cwd, agentDir: dir, modelRuntime, model, sessionManager, resourceLoader
    })
    t.after(async () => {
      await session.extensionRunner.emit({type: 'session_shutdown', reason: 'quit'})
      session.dispose()
      modelRuntime.dispose()
    })
    assert.deepEqual(extensionsResult.errors, [])
    const notices: string[] = [], errors: string[] = []
    const editor: string[] = []
    await session.bindExtensions({
      mode: 'tui', onError: e => errors.push(e.error),
      uiContext: {
        ...session.extensionRunner.getUIContext(),
        getEditorText: () => editor.at(-1) ?? '', setEditorText: s => { editor.push(s) },
        notify: s => { notices.push(s) }
      },
      commandContextActions: {
        waitForIdle: () => session.waitForIdle(), navigateTree: (id, opts) => session.navigateTree(id, opts)
      } as ExtensionCommandContextActions
    })
    const before = sessionManager.buildSessionProjection().messages
    await session.prompt(implicit ? '/brief' : '/brief ' + task)
    await session.waitForIdle()
    assert.deepEqual(errors, [])
    assert.equal(editor.length, 1, notices.join('\n'))
    if (implicit) assert.equal(editor[0], draft)
    else {
      assert.ok(editor[0].startsWith(draft))
      assert.match(editor[0], /GDP-wired is mandatory.*HOLD/)
    }
    assert.equal(seen.length, 3)
    assert.ok(firstContext.includes(task))
    assert.ok(!firstContext.includes(nonce))
    assert.match(JSON.stringify(seen[0]), implicit ? /current user request/i : /Review README\.md/)
    assert.ok(JSON.stringify(seen[0]).includes(String(calls[0].code)), 'missing read template')
    assert.deepEqual(seen.map(m => m.role), ['user', 'toolResult', 'toolResult'])
    assert.ok(JSON.stringify(seen[1]).includes(nonce), JSON.stringify(seen[1]))
    assert.equal(seen[2].role === 'toolResult' && seen[2].isError, true)
    assert.match(JSON.stringify(seen[2]), /read-only Fabric lookups/)
    assert.equal(readFileSync('README.md', 'utf8'), nonce)
    assert.deepEqual(sessionManager.buildSessionProjection().messages, before)
    assert.ok(JSON.stringify(sessionManager.getEntries()).includes(draft))
  })
}
