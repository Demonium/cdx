#!/usr/bin/env node
require('../src/cli')
  .main(process.argv)
  .catch((error) => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
