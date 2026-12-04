const { EventEmitter } = require('events')
const mockRequire = require('mock-require')
const sinon = require('sinon')
require('should')
require('should-sinon')

describe('appenders', function () {
  describe('slack', function () {
    let request, requestApi, slack
    beforeEach(function () {
      requestApi = { on: sinon.spy(), write: sinon.spy(), end: sinon.spy() }
      request = sinon.spy(() => requestApi)
      mockRequire('https', { request })
      slack = mockRequire.reRequire('../appenders').slack
    })
    afterEach(function () {
      mockRequire.stopAll()
    })
    it('should send messages', function () {
      const instance = slack({ token: 'chpoken', channel: 'ololo' })
      instance({ time: '1', level: 'error', category: '2', message: '3' })
      request.should.be.calledWith({
        hostname: 'slack.com',
        path: '/api/chat.postMessage',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': 98,
        },
      })
      requestApi.on.should.be.calledWith('error')
      const expectedPayload = 'token=chpoken&channel=ololo&icon_emoji=&mrkdwn=true&text='
        + encodeURIComponent('*1* `2` ```\n3\n```')
      requestApi.write.should.be.calledWith(expectedPayload)
      requestApi.end.should.be.called()
    })
  })
  describe('telegram', function () {
    let request, requestApi, telegram
    beforeEach(function () {
      requestApi = { on: sinon.spy(), write: sinon.spy(), end: sinon.spy() }
      request = sinon.spy(() => requestApi)
      mockRequire('https', { request })
      telegram = mockRequire.reRequire('../appenders').telegram
    })
    afterEach(function () {
      mockRequire.stopAll()
    })
    it('should send messages', function () {
      const botToken = '123:chpoken'
      const instance = telegram({ botToken, chatId: 'ololo' })
      instance({ time: '1', level: 'error', category: '2', message: '3' })
      request.should.be.calledWith({
        hostname: 'api.telegram.org',
        path: `/bot${botToken}/sendMessage`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': 74,
        },
      })
      requestApi.on.should.be.calledWith('error')
      const expectedPayload = JSON.stringify({
        chat_id: 'ololo',
        parse_mode: 'markdown',
        text: '*1* \n`2` ```\n3\n```',
      })
      requestApi.write.should.be.calledWith(expectedPayload)
      requestApi.end.should.be.called()
    })
  })
  describe('mattermost', function () {
    let request, requestApi, mattermost
    beforeEach(function () {
      requestApi = { on: sinon.spy(), write: sinon.spy(), end: sinon.spy() }
      request = sinon.spy(() => requestApi)
      mockRequire('https', { request })
      mattermost = mockRequire.reRequire('../appenders').mattermost
    })
    afterEach(function () {
      mockRequire.stopAll()
    })
    it('should send messages', function () {
      const instance = mattermost({ url: 'https://chat.ololo.com/hooks/chpoken' })
      instance({ time: '1', level: 'error', category: '2', message: '3' })
      request.should.be.calledWith({
        hostname: 'chat.ololo.com',
        port: null,
        path: '/hooks/chpoken',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': 33,
        },
      })
      requestApi.on.should.be.calledWith('error')
      const expectedPayload = JSON.stringify({ text: '**1** `2`\n```\n3\n```' })
      requestApi.write.should.be.calledWith(expectedPayload)
      requestApi.end.should.be.called()
    })
    it('should require url', function () {
      const create = () => mattermost({ })
      create.should.throw('URL is required.')
    })
    it('should keep both ends of a long message', function () {
      process.env.MAX_ERROR_MESSAGE_LENGTH = '40'
      try {
        const instance = mattermost({ url: 'https://chat.ololo.com/hooks/chpoken' })
        const message = 'a'.repeat(50) + 'b'.repeat(50)
        instance({ time: '1', level: 'error', category: '2', message })
      } finally {
        delete process.env.MAX_ERROR_MESSAGE_LENGTH
      }
      const { text } = JSON.parse(requestApi.write.firstCall.args[0])
      text.should.containEql('a'.repeat(17) + '\n ... \n' + 'b'.repeat(16))
    })
  })
  describe('logstash', function () {
    let socket, logstash
    beforeEach(function () {
      socket = {
        on: sinon.spy(),
        send: sinon.spy(),
        write: sinon.spy(),
        resume: sinon.spy(),
      }
      mockRequire('dgram', { createSocket: () => socket })
      mockRequire('net', { createConnection: () => socket })
      logstash = mockRequire.reRequire('../appenders').logstash
    })
    afterEach(function () {
      mockRequire.stopAll()
    })
    it('should send messages thru udp', function () {
      const instance = logstash({ url: 'udp://localhost:3000' })
      const message = { time: '2', level: 'debug', category: '3', message: '4' }
      instance(message)
      const buffer = Buffer.from(JSON.stringify(message) + '\n')
      socket.send.should.be.calledWith(buffer, 0, buffer.length, '3000', 'localhost')
    })
    it('should send messages thru tcp', function () {
      const instance = logstash({ url: 'tcp://localhost:3000' })
      const message = { time: '2', level: 'debug', category: '3', message: '4' }
      instance(message)
      const buffer = Buffer.from(JSON.stringify(message) + '\n')
      socket.write.should.be.calledWith(buffer)
    })
  })
  describe('logstash tcp reconnect', function () {
    const message = { time: '2', level: 'debug', category: '3', message: '4' }
    let sockets, createConnection, clock, consoleError, logstash
    beforeEach(function () {
      sockets = []
      createConnection = sinon.spy(() => {
        const socket = new EventEmitter()
        socket.write = sinon.spy()
        socket.resume = sinon.spy()
        socket.destroy = sinon.spy()
        sockets.push(socket)
        return socket
      })
      mockRequire('net', { createConnection })
      logstash = mockRequire.reRequire('../appenders').logstash
      clock = sinon.useFakeTimers()
      consoleError = sinon.stub(console, 'error')
    })
    afterEach(function () {
      consoleError.restore()
      clock.restore()
      mockRequire.stopAll()
    })
    it('should keep one connection while it works', function () {
      const instance = logstash({ url: 'tcp://localhost:3000' })
      instance(message)
      instance(message)
      createConnection.should.be.calledOnce()
      createConnection.should.be.calledWith({ host: 'localhost', port: '3000' })
      sockets[0].resume.should.be.called()
      sockets[0].write.should.be.calledTwice()
    })
    it('should reconnect at once after logstash closes the connection', function () {
      const instance = logstash({ url: 'tcp://localhost:3000' })
      instance(message)
      sockets[0].emit('end')
      sockets[0].destroy.should.be.called()
      instance(message)
      createConnection.should.be.calledTwice()
      sockets[1].write.should.be.calledOnce()
    })
    it('should reconnect after a failed write once the delay passes', function () {
      const instance = logstash({ url: 'tcp://localhost:3000', reconnectDelay: 500 })
      instance(message)
      sockets[0].write.firstCall.args[1](new Error('This socket has been ended by the other party'))
      sockets[0].destroy.should.be.called()
      instance(message)
      createConnection.should.be.calledOnce()
      clock.tick(500)
      instance(message)
      createConnection.should.be.calledTwice()
      sockets[1].write.should.be.calledOnce()
    })
    it('should wait before reconnecting after a socket error', function () {
      const instance = logstash({ url: 'tcp://localhost:3000' })
      instance(message)
      sockets[0].emit('error', new Error('connect ECONNREFUSED'))
      clock.tick(999)
      instance(message)
      createConnection.should.be.calledOnce()
      clock.tick(1)
      instance(message)
      createConnection.should.be.calledTwice()
    })
    it('should report a broken connection once and keep its successor', function () {
      const instance = logstash({ url: 'tcp://localhost:3000' })
      instance(message)
      instance(message)
      const [first, second] = sockets[0].write.args.map(args => args[1])
      first(new Error('write after end'))
      second(new Error('write after end'))
      consoleError.should.be.calledOnce()
      clock.tick(1000)
      instance(message)
      sockets[0].emit('error', new Error('late'))
      sockets[0].emit('close')
      instance(message)
      createConnection.should.be.calledTwice()
      sockets[1].destroy.should.not.be.called()
      sockets[1].write.should.be.calledTwice()
    })
  })
})
