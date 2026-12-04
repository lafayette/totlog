# totlog

The only true log: zero dependencies, categories, colors, events for flexible support of additional appending logic. Bonus: slack, telegram, mattermost and logstash appenders. Extra bonus: (almost) everything is tested.

[![main](https://github.com/lafayette/totlog/actions/workflows/main.yml/badge.svg)](https://github.com/lafayette/totlog/actions/workflows/main.yml)
[![Coverage Status](https://coveralls.io/repos/github/lafayette/totlog/badge.svg?branch=master)](https://coveralls.io/github/lafayette/totlog?branch=master)

## How to use

`mymodule.js`
```js
const log = require('totlog')(__filename)
log.debug('anything that %s could pass to %s', 'you', 'util.format')
// will output colored content to console with
// - time
// - category = module filename relative to project root folder
// - level
// - formatted message
```

Levels are `error`, `warn`, `info` and `debug`. `error` goes to `console.error`, the rest to
`console.log`; every level is emitted as a `message` event with its name in `message.level`.

## Advanced

`log.js`
```js
const log = require('totlog')
module.exports = log
const slack = log.appenders.slack({ token: 'chpoken', channel: 'alerts', icon: ':hideyourpain:' })
log.on('message', message => {
	if (message.level == 'error') {
		slack(message)
	}
})
// notice how easy it is to define custom appending logic
// everything you need is JS knowledge
// without experiencing complex and/or obscure APIs
```

`mymodule.js`
```js
const log = require('./log')(__filename)
log.error('anything that %s could pass to %s', 'you', 'util.format')
// message will appear both in console and in slack
```

## Appenders

```js
const slack = log.appenders.slack({ token, channel, icon })
const telegram = log.appenders.telegram({ botToken, chatId })
const mattermost = log.appenders.mattermost({ url, channel, username, icon })
const logstashTcp = log.appenders.logstash({ url: 'tcp://host:port' })
const logstashUdp = log.appenders.logstash({ url: 'udp://host:port' })
```

`mattermost` takes the full incoming webhook URL (`https://chat.example.com/hooks/xxxxxxxx`).
`channel`, `username` and `icon` (an emoji name such as `:robot_face:`) are optional and override the
defaults configured for the webhook.

`telegram` and `mattermost` truncate the message to `MAX_ERROR_MESSAGE_LENGTH` characters (700 by
default), keeping the first and the last half rather than just the beginning — for a long error the
actual cause is usually at the end.

The TCP `logstash` appender drops a broken connection (an error, a failed write, or logstash
closing it) and opens a new one on the next message. After an error it waits `reconnectDelay`
milliseconds first (1000 by default), so an unreachable logstash is not dialled on every message.

## License

MIT