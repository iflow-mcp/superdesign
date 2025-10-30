#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import fs from 'fs/promises';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { glob } from 'glob';

const execAsync = promisify(exec);

// Tool implementations
async function readTool(args) {
  try {
    const content = await fs.readFile(args.path, 'utf-8');
    return {
      content: [
        {
          type: 'text',
          text: content,
        },
      ],
    };
  } catch (error) {
    throw new Error(`Failed to read file: ${error.message}`);
  }
}

async function writeTool(args) {
  try {
    await fs.writeFile(args.path, args.content, 'utf-8');
    return {
      content: [
        {
          type: 'text',
          text: `Successfully wrote to ${args.path}`,
        },
      ],
    };
  } catch (error) {
    throw new Error(`Failed to write file: ${error.message}`);
  }
}

async function editTool(args) {
  try {
    let content = await fs.readFile(args.path, 'utf-8');

    for (const edit of args.edits) {
      content = content.replace(edit.oldText, edit.newText);
    }

    await fs.writeFile(args.path, content, 'utf-8');
    return {
      content: [
        {
          type: 'text',
          text: `Successfully edited ${args.path}`,
        },
      ],
    };
  } catch (error) {
    throw new Error(`Failed to edit file: ${error.message}`);
  }
}

async function lsTool(args) {
  try {
    const items = await fs.readdir(args.path, { withFileTypes: true });
    const result = items.map(item => {
      const type = item.isDirectory() ? '[DIR]' : '[FILE]';
      return `${type} ${item.name}`;
    }).join('\n');

    return {
      content: [
        {
          type: 'text',
          text: result,
        },
      ],
    };
  } catch (error) {
    throw new Error(`Failed to list directory: ${error.message}`);
  }
}

async function grepTool(args) {
  try {
    const command = args.recursive
      ? `grep -r "${args.pattern}" "${args.path}"`
      : `grep "${args.pattern}" "${args.path}"`;

    const { stdout } = await execAsync(command);
    return {
      content: [
        {
          type: 'text',
          text: stdout,
        },
      ],
    };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `No matches found for pattern: ${args.pattern}`,
        },
      ],
    };
  }
}

async function globTool(args) {
  try {
    const files = await glob(args.pattern, { cwd: args.cwd || '.' });
    return {
      content: [
        {
          type: 'text',
          text: files.join('\n'),
        },
      ],
    };
  } catch (error) {
    throw new Error(`Failed to glob search: ${error.message}`);
  }
}

async function bashTool(args) {
  try {
    const { stdout, stderr } = await execAsync(args.command, {
      cwd: args.cwd || process.cwd()
    });
    return {
      content: [
        {
          type: 'text',
          text: stdout + (stderr ? `\nSTDERR: ${stderr}` : ''),
        },
      ],
    };
  } catch (error) {
    throw new Error(`Command failed: ${error.message}`);
  }
}

async function multiEditTool(args) {
  return await editTool(args);
}

class SuperdesignMCPServer {
  constructor() {
    this.server = new Server(
      {
        name: 'superdesign-mcp-server',
        version: '0.0.14',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupToolHandlers();
    this.setupErrorHandling();
  }

  setupErrorHandling() {
    this.server.onerror = (error) => console.error('[MCP Error]', error);
    process.on('SIGINT', async () => {
      await this.server.close();
      process.exit(0);
    });
  }

  setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'read_file',
            description: 'Read the complete contents of a file from the file system.',
            inputSchema: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'The path to the file to read',
                },
              },
              required: ['path'],
            },
          },
          {
            name: 'write_file',
            description: 'Create a new file or completely overwrite an existing file with new content.',
            inputSchema: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'The path to the file to write',
                },
                content: {
                  type: 'string',
                  description: 'The content to write to the file',
                },
              },
              required: ['path', 'content'],
            },
          },
          {
            name: 'edit_file',
            description: 'Make line-based edits to a text file.',
            inputSchema: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'The path to the file to edit',
                },
                edits: {
                  type: 'array',
                  description: 'Array of edit operations',
                  items: {
                    type: 'object',
                    properties: {
                      oldText: {
                        type: 'string',
                        description: 'The text to replace',
                      },
                      newText: {
                        type: 'string',
                        description: 'The new text',
                      },
                    },
                    required: ['oldText', 'newText'],
                  },
                },
              },
              required: ['path', 'edits'],
            },
          },
          {
            name: 'list_directory',
            description: 'Get a detailed listing of all files and directories in a specified path.',
            inputSchema: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'The directory path to list',
                },
              },
              required: ['path'],
            },
          },
          {
            name: 'grep_search',
            description: 'Search for patterns in files using grep-like functionality.',
            inputSchema: {
              type: 'object',
              properties: {
                pattern: {
                  type: 'string',
                  description: 'The pattern to search for',
                },
                path: {
                  type: 'string',
                  description: 'The path to search in',
                },
                recursive: {
                  type: 'boolean',
                  description: 'Whether to search recursively',
                  default: false,
                },
              },
              required: ['pattern', 'path'],
            },
          },
          {
            name: 'glob_search',
            description: 'Find files and directories using glob patterns.',
            inputSchema: {
              type: 'object',
              properties: {
                pattern: {
                  type: 'string',
                  description: 'The glob pattern to match',
                },
                cwd: {
                  type: 'string',
                  description: 'The working directory for the search',
                  default: '.',
                },
              },
              required: ['pattern'],
            },
          },
          {
            name: 'bash_command',
            description: 'Execute bash commands and return the output.',
            inputSchema: {
              type: 'object',
              properties: {
                command: {
                  type: 'string',
                  description: 'The bash command to execute',
                },
                cwd: {
                  type: 'string',
                  description: 'The working directory for the command',
                },
              },
              required: ['command'],
            },
          },
          {
            name: 'multi_edit_file',
            description: 'Make multiple edits to a file in a single operation.',
            inputSchema: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'The path to the file to edit',
                },
                edits: {
                  type: 'array',
                  description: 'Array of edit operations',
                  items: {
                    type: 'object',
                    properties: {
                      oldText: {
                        type: 'string',
                        description: 'The text to replace',
                      },
                      newText: {
                        type: 'string',
                        description: 'The new text',
                      },
                    },
                    required: ['oldText', 'newText'],
                  },
                },
              },
              required: ['path', 'edits'],
            },
          },
        ],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'read_file':
            return await readTool(args);
          case 'write_file':
            return await writeTool(args);
          case 'edit_file':
            return await editTool(args);
          case 'list_directory':
            return await lsTool(args);
          case 'grep_search':
            return await grepTool(args);
          case 'glob_search':
            return await globTool(args);
          case 'bash_command':
            return await bashTool(args);
          case 'multi_edit_file':
            return await multiEditTool(args);
          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Unknown tool: ${name}`
            );
        }
      } catch (error) {
        throw new McpError(
          ErrorCode.InternalError,
          `Tool execution failed: ${error.message}`
        );
      }
    });
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('Superdesign MCP server running on stdio');
  }
}

const server = new SuperdesignMCPServer();
server.run().catch(console.error);