#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';

// Rate limiting configuration (Socrata allows generous limits without app token)
const RATE_LIMIT = 500; // requests per hour (conservative without app token)
const RATE_WINDOW = 3600000; // 1 hour in milliseconds

// Known dataset IDs for Maryland Open Data
const DATASETS = {
  STATE_PAYMENTS: '7syw-q4cy',
  STATE_FTES: 'x8qy-486w',
  SCHOOL_SPENDING: 't6vk-rvwe',
};

class RateLimiter {
  private tokens: number;
  private lastRefill: number;

  constructor(private limit: number, private window: number) {
    this.tokens = limit;
    this.lastRefill = Date.now();
  }

  canMakeRequest(): boolean {
    this.refill();
    return this.tokens > 0;
  }

  consumeToken(): void {
    this.tokens--;
  }

  private refill(): void {
    const now = Date.now();
    const timePassed = now - this.lastRefill;
    const tokensToAdd = Math.floor((timePassed / this.window) * this.limit);

    if (tokensToAdd > 0) {
      this.tokens = Math.min(this.limit, this.tokens + tokensToAdd);
      this.lastRefill = now;
    }
  }
}

class MarylandOpenDataServer {
  private server: Server;
  private axiosInstance: AxiosInstance;
  private rateLimiter: RateLimiter;

  constructor() {
    this.server = new Server(
      {
        name: 'maryland-opendata-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.axiosInstance = axios.create({
      baseURL: 'https://opendata.maryland.gov/resource',
      headers: {
        'Accept': 'application/json',
      },
    });

    this.rateLimiter = new RateLimiter(RATE_LIMIT, RATE_WINDOW);

    this.setupToolHandlers();

    // Error handling
    this.server.onerror = (error) => console.error('[MCP Error]', error);
    process.on('SIGINT', async () => {
      await this.server.close();
      process.exit(0);
    });
  }

  private setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'search_state_payments',
          description: 'Search Maryland state payments by vendor name, agency, fiscal year, or amount. Returns payments made by state agencies to vendors, local governments, non-profits, and individuals from FY2008-FY2024.',
          inputSchema: {
            type: 'object',
            properties: {
              vendor_name: {
                type: 'string',
                description: 'Vendor name to search for (case-insensitive, partial match supported)'
              },
              agency_name: {
                type: 'string',
                description: 'Optional: Filter by state agency name'
              },
              fiscal_year: {
                type: 'number',
                description: 'Optional: Filter by fiscal year (e.g., 2023)'
              },
              min_amount: {
                type: 'number',
                description: 'Optional: Minimum payment amount'
              },
              max_amount: {
                type: 'number',
                description: 'Optional: Maximum payment amount'
              },
              category: {
                type: 'string',
                description: 'Optional: Payment category (e.g., "Vendor Payment")'
              },
              limit: {
                type: 'number',
                description: 'Optional: Maximum number of results (default 100, max 1000)'
              },
              offset: {
                type: 'number',
                description: 'Optional: Number of results to skip for pagination'
              }
            },
            required: []
          }
        },
        {
          name: 'get_vendor_payment_totals',
          description: 'Get aggregated payment totals grouped by vendor or agency. Useful for finding top vendors by total payments or analyzing agency spending patterns.',
          inputSchema: {
            type: 'object',
            properties: {
              group_by: {
                type: 'string',
                enum: ['vendor', 'agency'],
                description: 'Group results by vendor_name or agency_name'
              },
              fiscal_year: {
                type: 'number',
                description: 'Optional: Filter by fiscal year'
              },
              min_total: {
                type: 'number',
                description: 'Optional: Minimum total amount to include'
              },
              limit: {
                type: 'number',
                description: 'Optional: Maximum number of results (default 50)'
              }
            },
            required: ['group_by']
          }
        },
        {
          name: 'query_dataset',
          description: 'Execute a custom SoQL query against any Maryland Open Data dataset. Use this for advanced queries not covered by other tools.',
          inputSchema: {
            type: 'object',
            properties: {
              dataset_id: {
                type: 'string',
                description: 'Dataset identifier (e.g., "7syw-q4cy" for state payments)'
              },
              select: {
                type: 'string',
                description: 'Optional: Columns to select (default: *)'
              },
              where: {
                type: 'string',
                description: 'Optional: SoQL WHERE clause for filtering'
              },
              order: {
                type: 'string',
                description: 'Optional: Column to order by (add DESC for descending)'
              },
              group: {
                type: 'string',
                description: 'Optional: Column(s) to group by for aggregation'
              },
              limit: {
                type: 'number',
                description: 'Optional: Maximum number of results (default 100)'
              },
              offset: {
                type: 'number',
                description: 'Optional: Number of results to skip'
              }
            },
            required: ['dataset_id']
          }
        },
        {
          name: 'get_dataset_info',
          description: 'Get metadata about a Maryland Open Data dataset including column names, types, and descriptions.',
          inputSchema: {
            type: 'object',
            properties: {
              dataset_id: {
                type: 'string',
                description: 'Dataset identifier (e.g., "7syw-q4cy" for state payments)'
              }
            },
            required: ['dataset_id']
          }
        },
        {
          name: 'list_available_datasets',
          description: 'List commonly used Maryland Open Data datasets for campaign finance and government spending research.',
          inputSchema: {
            type: 'object',
            properties: {}
          }
        }
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (!this.rateLimiter.canMakeRequest()) {
        throw new McpError(
          ErrorCode.InvalidRequest,
          'Rate limit exceeded. Please try again later.'
        );
      }

      try {
        switch (request.params.name) {
          case 'search_state_payments':
            return await this.handleSearchStatePayments(request.params.arguments);
          case 'get_vendor_payment_totals':
            return await this.handleGetVendorPaymentTotals(request.params.arguments);
          case 'query_dataset':
            return await this.handleQueryDataset(request.params.arguments);
          case 'get_dataset_info':
            return await this.handleGetDatasetInfo(request.params.arguments);
          case 'list_available_datasets':
            return await this.handleListAvailableDatasets();
          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Unknown tool: ${request.params.name}`
            );
        }
      } catch (error) {
        if (axios.isAxiosError(error)) {
          const message = error.response?.data?.message || error.message;
          throw new McpError(
            ErrorCode.InvalidRequest,
            `Maryland Open Data API error: ${message}`
          );
        }
        throw error;
      }
    });
  }

  private async handleSearchStatePayments(args: any) {
    const schema = z.object({
      vendor_name: z.string().optional(),
      agency_name: z.string().optional(),
      fiscal_year: z.number().optional(),
      min_amount: z.number().optional(),
      max_amount: z.number().optional(),
      category: z.string().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    });

    const params = schema.parse(args);
    this.rateLimiter.consumeToken();

    // Build SoQL WHERE clause
    const conditions: string[] = [];

    if (params.vendor_name) {
      conditions.push(`upper(vendor_name) like upper('%${params.vendor_name}%')`);
    }
    if (params.agency_name) {
      conditions.push(`upper(agency_name) like upper('%${params.agency_name}%')`);
    }
    if (params.fiscal_year) {
      conditions.push(`fiscal_year = '${params.fiscal_year}'`);
    }
    if (params.min_amount !== undefined) {
      conditions.push(`amount >= ${params.min_amount}`);
    }
    if (params.max_amount !== undefined) {
      conditions.push(`amount <= ${params.max_amount}`);
    }
    if (params.category) {
      conditions.push(`category = '${params.category}'`);
    }

    const queryParams: Record<string, string> = {
      $limit: String(Math.min(params.limit || 100, 1000)),
      $order: 'amount DESC',
    };

    if (conditions.length > 0) {
      queryParams.$where = conditions.join(' AND ');
    }
    if (params.offset) {
      queryParams.$offset = String(params.offset);
    }

    const response = await this.axiosInstance.get(`/${DATASETS.STATE_PAYMENTS}.json`, {
      params: queryParams,
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            count: response.data.length,
            results: response.data,
          }, null, 2),
        },
      ],
    };
  }

  private async handleGetVendorPaymentTotals(args: any) {
    const schema = z.object({
      group_by: z.enum(['vendor', 'agency']),
      fiscal_year: z.number().optional(),
      min_total: z.number().optional(),
      limit: z.number().optional(),
    });

    const params = schema.parse(args);
    this.rateLimiter.consumeToken();

    const groupColumn = params.group_by === 'vendor' ? 'vendor_name' : 'agency_name';

    const queryParams: Record<string, string> = {
      $select: `${groupColumn}, sum(amount) as total_amount, count(*) as payment_count`,
      $group: groupColumn,
      $order: 'total_amount DESC',
      $limit: String(params.limit || 50),
    };

    const conditions: string[] = [];
    if (params.fiscal_year) {
      conditions.push(`fiscal_year = '${params.fiscal_year}'`);
    }
    if (params.min_total !== undefined) {
      queryParams.$having = `sum(amount) >= ${params.min_total}`;
    }
    if (conditions.length > 0) {
      queryParams.$where = conditions.join(' AND ');
    }

    const response = await this.axiosInstance.get(`/${DATASETS.STATE_PAYMENTS}.json`, {
      params: queryParams,
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            grouped_by: groupColumn,
            count: response.data.length,
            results: response.data,
          }, null, 2),
        },
      ],
    };
  }

  private async handleQueryDataset(args: any) {
    const schema = z.object({
      dataset_id: z.string(),
      select: z.string().optional(),
      where: z.string().optional(),
      order: z.string().optional(),
      group: z.string().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    });

    const params = schema.parse(args);
    this.rateLimiter.consumeToken();

    const queryParams: Record<string, string> = {
      $limit: String(params.limit || 100),
    };

    if (params.select) {
      queryParams.$select = params.select;
    }
    if (params.where) {
      queryParams.$where = params.where;
    }
    if (params.order) {
      queryParams.$order = params.order;
    }
    if (params.group) {
      queryParams.$group = params.group;
    }
    if (params.offset) {
      queryParams.$offset = String(params.offset);
    }

    const response = await this.axiosInstance.get(`/${params.dataset_id}.json`, {
      params: queryParams,
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            dataset_id: params.dataset_id,
            count: response.data.length,
            results: response.data,
          }, null, 2),
        },
      ],
    };
  }

  private async handleGetDatasetInfo(args: any) {
    const schema = z.object({
      dataset_id: z.string(),
    });

    const { dataset_id } = schema.parse(args);
    this.rateLimiter.consumeToken();

    // Get metadata from Socrata metadata endpoint
    const response = await axios.get(
      `https://opendata.maryland.gov/api/views/${dataset_id}.json`
    );

    const metadata = response.data;

    // Extract relevant information
    const info = {
      name: metadata.name,
      description: metadata.description,
      category: metadata.category,
      attribution: metadata.attribution,
      rowCount: metadata.rowCount,
      createdAt: metadata.createdAt,
      updatedAt: metadata.rowsUpdatedAt,
      columns: metadata.columns?.map((col: any) => ({
        name: col.fieldName,
        displayName: col.name,
        type: col.dataTypeName,
        description: col.description,
      })),
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(info, null, 2),
        },
      ],
    };
  }

  private async handleListAvailableDatasets() {
    const datasets = [
      {
        id: DATASETS.STATE_PAYMENTS,
        name: 'State of Maryland Payments Data: FY2008 to FY2024',
        description: 'All payments made by state agencies to vendors, local governments, non-profits, and individuals',
        columns: ['fiscal_year', 'agency_name', 'vendor_name', 'vendor_zip', 'amount', 'date', 'category'],
        use_cases: [
          'Find payments to specific vendors (e.g., law firms, contractors)',
          'Analyze agency spending patterns',
          'Cross-reference campaign donors with state vendors',
        ],
      },
      {
        id: DATASETS.STATE_FTES,
        name: 'State of Maryland Full Time Equivalents',
        description: 'Operating budget data for FTE salaries FY2017-FY2026',
        use_cases: [
          'Track staffing levels by agency',
          'Analyze salary expenditures',
        ],
      },
      {
        id: DATASETS.SCHOOL_SPENDING,
        name: 'County Board of Education - Spending Disclosures',
        description: 'School board payments to vendors receiving $25,000+ annually (FY2019+)',
        use_cases: [
          'Track education spending',
          'Identify major education contractors',
        ],
      },
    ];

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            datasets,
            note: 'Use get_dataset_info for full column details on any dataset',
          }, null, 2),
        },
      ],
    };
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('Maryland Open Data MCP server running on stdio');
  }
}

const server = new MarylandOpenDataServer();
server.run().catch(console.error);
