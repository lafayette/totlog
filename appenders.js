const https = require('https')
const http = require('http')
const querystring = require('querystring')
const dgram = require('dgram')
const net = require('net')
const { URL } = require('url')

const log = require('./')(__filename, true)

module.exports = { slack, telegram, mattermost, logstash }

function slack ({ token, channel, icon }) {
  if (!token) {
    throw new Error('Token is required.')
  }

  if (!channel) {
    throw new Error('Channel is required.')
  }

  return function (ev) {
    const payload = querystring.stringify({
      token: token,
      channel: channel,
      icon_emoji: icon,
      mrkdwn: true,
      text: `*${ev.time}* ${'`'}${ev.category}${'`'} ${'```\n'}${ev.message}${'\n```'}`,
    })

    const request = https.request({
      hostname: 'slack.com',
      path: '/api/chat.postMessage',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, handleResponse)

    request.on('error', handlError)
    request.write(payload)
    request.end()

    function handleResponse (response) {
      if (response.statusCode !== 200) {
        handlError(new Error(String(response.statusCode)))
      }
      response.on('error', handlError)
    }

    function handlError (error) {
      log.error(`failed to send message to slack due to ${error.stack}`)
    }
  }
}

function telegram ({ botToken, chatId }) {
  if (!botToken) {
    throw new Error('botToken is required.')
  }

  if (!chatId) {
    throw new Error('chatId is required.')
  }

  return function (ev) {
    const truncatedMessage = truncate(ev.message)
    const payload = JSON.stringify({
      chat_id: chatId,
      parse_mode: 'markdown',
      text: `*${ev.time}* ${'\n`'}${ev.category}${'`'} ${'```\n'}${truncatedMessage}${'\n```'}`,
    })

    const request = https.request({
      hostname: 'api.telegram.org',
      path: `/bot${botToken}/sendMessage`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, handleResponse)

    request.on('error', handlError)
    request.write(payload)
    request.end()

    function handleResponse (response) {
      if (response.statusCode !== 200) {
        handlError(new Error(String(response.statusCode)))
      }
      response.on('error', handlError)
    }

    function handlError (error) {
      log.error(`failed to send message to telegram due to ${error.stack}`)
    }
  }
}

function mattermost ({ url, channel, username, icon }) {
  if (!url) {
    throw new Error('URL is required.')
  }

  const { protocol, hostname, port, pathname, search } = new URL(url)

  if (protocol != 'http:' && protocol != 'https:') {
    throw new Error('Only HTTP and HTTPS protocols are supported.')
  }

  const transport = protocol === 'https:' ? https : http

  return function (ev) {
    const truncatedMessage = truncate(ev.message)
    const payload = JSON.stringify({
      channel: channel,
      username: username,
      icon_emoji: icon,
      text: `**${ev.time}** ${'`'}${ev.category}${'`'}${'\n```\n'}${truncatedMessage}${'\n```'}`,
    })

    const request = transport.request({
      hostname: hostname,
      port: port || null,
      path: `${pathname}${search}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, handleResponse)

    request.on('error', handlError)
    request.write(payload)
    request.end()

    function handleResponse (response) {
      if (response.statusCode !== 200) {
        handlError(new Error(String(response.statusCode)))
      }
      response.on('error', handlError)
      response.resume()
    }

    function handlError (error) {
      log.error(`failed to send message to mattermost due to ${error.stack}`)
    }
  }
}

function logstash ({ url, reconnectDelay = 1000 }) {
  if (!url) {
    throw new Error('URL is required.')
  }

  const protocol = url.slice(0, 6)

  if (protocol != 'udp://' && protocol != 'tcp://') {
    throw new Error('Only TCP and UDP protocols are supported.')
  }

  url = url.slice(6)

  const [host, port] = url.split(':')

  if (!port) {
    throw new Error('Port is required.')
  }

  let udpSocket
  function udp (ev) {
    if (!udpSocket) {
      udpSocket = dgram.createSocket('udp4')
      udpSocket.on('error', error => {
        log.error(`udp socket error ${error.stack}`)
        udpSocket.close()
        udpSocket = null
      })
    }

    const buffer = Buffer.from(JSON.stringify(ev) + '\n')
    udpSocket.send(buffer, 0, buffer.length, port, host, error => {
      if (!error) {
        return
      }
      log.error(`failed to send message to logstash due to ${error.stack}`)
    })
  }

  // A broken connection is dropped and the next message opens a new one. Only the
  // socket's 'error' used to drop it, so when logstash closed the connection
  // gracefully (FIN, e.g. on restart) every later write failed with "This socket
  // has been ended by the other party" until the process was restarted.
  let tcpSocket
  let reconnectAt = 0
  function tcp (ev) {
    if (!tcpSocket) {
      if (Date.now() < reconnectAt) {
        return
      }
      tcpSocket = connectTcp()
    }

    const socket = tcpSocket
    const buffer = Buffer.from(JSON.stringify(ev) + '\n')
    socket.write(buffer, error => {
      if (error) {
        dropTcp(socket, `failed to send message to logstash due to ${error.stack}`, true)
      }
    })
  }

  function connectTcp () {
    const socket = net.createConnection({ host, port })
    socket.on('error', error => dropTcp(socket, `tcp socket error ${error.stack}`, true))
    socket.on('end', () => dropTcp(socket, 'logstash closed the connection', false))
    socket.on('close', () => dropTcp(socket, null, false))
    // logstash sends nothing, but 'end' only fires once the readable side is consumed
    socket.resume()
    return socket
  }

  // Events of a socket that was already replaced are ignored, so that one broken
  // connection is reported once and never takes down its successor. After an error
  // the reconnect waits reconnectDelay, so an unreachable logstash is not dialled on
  // every message; after a graceful close it reconnects on the next message.
  function dropTcp (socket, reason, failed) {
    if (socket !== tcpSocket) {
      return
    }
    tcpSocket = null
    socket.destroy()
    if (failed) {
      reconnectAt = Date.now() + reconnectDelay
    }
    if (reason) {
      log.error(reason)
    }
  }

  function shutdownTcp () {
    if (tcpSocket) {
      tcpSocket.destroy()
    }
  }

  process.on('SIGINT', shutdownTcp)
  process.on('SIGTERM', shutdownTcp)

  return protocol === 'tcp://' ? tcp : udp
}

// keeps both ends of the message: the tail usually carries the actual cause
function truncate (message) {
  const length = Number(process.env.MAX_ERROR_MESSAGE_LENGTH) || 700
  const omission = '\n ... \n'
  const kept = length - omission.length

  if (message.length <= length || kept <= 0) {
    return message.slice(0, length)
  }

  const head = Math.ceil(kept / 2)

  return `${message.slice(0, head)}${omission}${message.slice(head - kept)}`
}
