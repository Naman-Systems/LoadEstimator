#!/usr/bin/env node
require('ts-node').register({ project: require('path').join(__dirname, '..', 'tsconfig.json') });
require('../src/partitiondemo/kvNode.ts').start();
