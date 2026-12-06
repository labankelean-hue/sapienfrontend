export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      approval_workflows: {
        Row: {
          approval_levels: number
          approvers: NonNullable<Json>
          created_at: string
          id: string
          is_active: boolean | null
          max_amount: number | null
          min_amount: number | null
          name: string
          organization_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approval_levels?: number
          approvers: NonNullable<Json>
          created_at?: string
          id?: string
          is_active?: boolean | null
          max_amount?: number | null
          min_amount?: number | null
          name: string
          organization_id?: string | null
          updated_at?: string
        }
        Update: {
          approval_levels?: number
          approvers?: NonNullable<Json>
          created_at?: string
          id?: string
          is_active?: boolean | null
          max_amount?: number | null
          min_amount?: number | null
          name?: string
          organization_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          branch_id: string | null
          created_at: string
          device_info: Json | null
          id: string
          new_value: Json | null
          old_value: Json | null
          performed_by: string | null
          reason: string | null
          reference_no: string | null
          source_id: string | null
          source_table: string
        }
        ComputedFields: never
        Insert: {
          action: string
          branch_id?: string | null
          created_at?: string
          device_info?: Json | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          performed_by?: string | null
          reason?: string | null
          reference_no?: string | null
          source_id?: string | null
          source_table: string
        }
        Update: {
          action?: string
          branch_id?: string | null
          created_at?: string
          device_info?: Json | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          performed_by?: string | null
          reason?: string | null
          reference_no?: string | null
          source_id?: string | null
          source_table?: string
        }
        Relationships: []
      }
      branches: {
        Row: {
          address: string | null
          created_at: string
          id: string
          is_active: boolean
          name: string
          phone: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          phone?: string | null
        }
        Update: {
          address?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          phone?: string | null
        }
        Relationships: []
      }
      cashier_performance: {
        Row: {
          average_transaction_value: number | null
          branch_id: string | null
          cancelled_count: number | null
          cash_sales: number | null
          cashier_id: string
          created_at: string
          credit_sales: number | null
          id: string
          largest_sale: number | null
          mpesa_sales: number | null
          performance_date: string
          profit_generated: number | null
          returned_count: number | null
          shift_end: string | null
          shift_start: string | null
          shop_id: string | null
          smallest_sale: number | null
          total_cancelled: number | null
          total_discount: number | null
          total_returned: number | null
          total_sales: number | null
          transaction_count: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          average_transaction_value?: number | null
          branch_id?: string | null
          cancelled_count?: number | null
          cash_sales?: number | null
          cashier_id: string
          created_at?: string
          credit_sales?: number | null
          id?: string
          largest_sale?: number | null
          mpesa_sales?: number | null
          performance_date: string
          profit_generated?: number | null
          returned_count?: number | null
          shift_end?: string | null
          shift_start?: string | null
          shop_id?: string | null
          smallest_sale?: number | null
          total_cancelled?: number | null
          total_discount?: number | null
          total_returned?: number | null
          total_sales?: number | null
          transaction_count?: number | null
          updated_at?: string
        }
        Update: {
          average_transaction_value?: number | null
          branch_id?: string | null
          cancelled_count?: number | null
          cash_sales?: number | null
          cashier_id?: string
          created_at?: string
          credit_sales?: number | null
          id?: string
          largest_sale?: number | null
          mpesa_sales?: number | null
          performance_date?: string
          profit_generated?: number | null
          returned_count?: number | null
          shift_end?: string | null
          shift_start?: string | null
          shop_id?: string | null
          smallest_sale?: number | null
          total_cancelled?: number | null
          total_discount?: number | null
          total_returned?: number | null
          total_sales?: number | null
          transaction_count?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cashier_performance_cashier_id_fkey"
            columns: ["cashier_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_expenses: {
        Row: {
          amount_paid: number | null
          balance_due: number
          created_at: string
          days_overdue: number | null
          due_date: string | null
          expense_id: string
          id: string
          invoice_number: string | null
          original_amount: number
          payment_schedule: Json | null
          penalties: number | null
          status: string | null
          supplier_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number | null
          balance_due: number
          created_at?: string
          days_overdue?: number | null
          due_date?: string | null
          expense_id: string
          id?: string
          invoice_number?: string | null
          original_amount: number
          payment_schedule?: Json | null
          penalties?: number | null
          status?: string | null
          supplier_id: string
          updated_at?: string
        }
        Update: {
          amount_paid?: number | null
          balance_due?: number
          created_at?: string
          days_overdue?: number | null
          due_date?: string | null
          expense_id?: string
          id?: string
          invoice_number?: string | null
          original_amount?: number
          payment_schedule?: Json | null
          penalties?: number | null
          status?: string | null
          supplier_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_expenses_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: true
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_expenses_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: true
            referencedRelation: "expenses_pending_approval"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_expenses_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: true
            referencedRelation: "expenses_recent"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_expenses_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_performance_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_expenses_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_payments: {
        Row: {
          amount: number
          created_at: string
          customer_id: string
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          notes: string | null
          received_by: string | null
          reference: string | null
          sale_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          customer_id: string
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          received_by?: string | null
          reference?: string | null
          sale_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          customer_id?: string
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          received_by?: string | null
          reference?: string | null
          sale_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credit_payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_payments_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          address: string | null
          created_at: string
          credit_limit: number
          current_balance: number
          email: string | null
          id: string
          is_active: boolean
          name: string
          notes: string | null
          phone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          credit_limit?: number
          current_balance?: number
          email?: string | null
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          phone?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          credit_limit?: number
          current_balance?: number
          email?: string | null
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      deliveries: {
        Row: {
          amount_collected: number
          amount_due: number
          branch_id: string | null
          contact_phone: string | null
          created_at: string
          created_by: string | null
          customer_id: string | null
          delivered_at: string | null
          delivery_address: string | null
          dispatched_at: string | null
          distributor_id: string | null
          driver_id: string | null
          id: string
          notes: string | null
          pod_notes: string | null
          pod_signer: string | null
          sale_id: string | null
          scheduled_for: string | null
          status: Database["public"]["Enums"]["delivery_status"]
          updated_at: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_collected?: number
          amount_due?: number
          branch_id?: string | null
          contact_phone?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          delivered_at?: string | null
          delivery_address?: string | null
          dispatched_at?: string | null
          distributor_id?: string | null
          driver_id?: string | null
          id?: string
          notes?: string | null
          pod_notes?: string | null
          pod_signer?: string | null
          sale_id?: string | null
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["delivery_status"]
          updated_at?: string
          vehicle_id?: string | null
        }
        Update: {
          amount_collected?: number
          amount_due?: number
          branch_id?: string | null
          contact_phone?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          delivered_at?: string | null
          delivery_address?: string | null
          dispatched_at?: string | null
          distributor_id?: string | null
          driver_id?: string | null
          id?: string
          notes?: string | null
          pod_notes?: string | null
          pod_signer?: string | null
          sale_id?: string | null
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["delivery_status"]
          updated_at?: string
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deliveries_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      dispatch_items: {
        Row: {
          batch_id: string | null
          created_at: string
          dispatch_id: string
          id: string
          product_id: string
          quantity_dispatched: number | null
          quantity_packed: number | null
          quantity_picked: number | null
          quantity_requested: number
          status: string | null
        }
        ComputedFields: never
        Insert: {
          batch_id?: string | null
          created_at?: string
          dispatch_id: string
          id?: string
          product_id: string
          quantity_dispatched?: number | null
          quantity_packed?: number | null
          quantity_picked?: number | null
          quantity_requested: number
          status?: string | null
        }
        Update: {
          batch_id?: string | null
          created_at?: string
          dispatch_id?: string
          id?: string
          product_id?: string
          quantity_dispatched?: number | null
          quantity_packed?: number | null
          quantity_picked?: number | null
          quantity_requested?: number
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dispatch_items_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "product_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dispatch_items_dispatch_id_fkey"
            columns: ["dispatch_id"]
            isOneToOne: false
            referencedRelation: "dispatch_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dispatch_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      dispatch_orders: {
        Row: {
          actual_arrival: string | null
          created_at: string
          dispatch_date: string | null
          dispatch_notes: string | null
          dispatch_number: string
          dispatch_type: string
          dispatched_by: string | null
          driver_name: string | null
          estimated_arrival: string | null
          from_store_id: string
          id: string
          packed_by: string | null
          picker_id: string | null
          received_by: string | null
          receiving_notes: string | null
          status: string
          stock_request_id: string | null
          to_store_id: string
          updated_at: string
          vehicle_number: string | null
        }
        ComputedFields: never
        Insert: {
          actual_arrival?: string | null
          created_at?: string
          dispatch_date?: string | null
          dispatch_notes?: string | null
          dispatch_number: string
          dispatch_type?: string
          dispatched_by?: string | null
          driver_name?: string | null
          estimated_arrival?: string | null
          from_store_id: string
          id?: string
          packed_by?: string | null
          picker_id?: string | null
          received_by?: string | null
          receiving_notes?: string | null
          status?: string
          stock_request_id?: string | null
          to_store_id: string
          updated_at?: string
          vehicle_number?: string | null
        }
        Update: {
          actual_arrival?: string | null
          created_at?: string
          dispatch_date?: string | null
          dispatch_notes?: string | null
          dispatch_number?: string
          dispatch_type?: string
          dispatched_by?: string | null
          driver_name?: string | null
          estimated_arrival?: string | null
          from_store_id?: string
          id?: string
          packed_by?: string | null
          picker_id?: string | null
          received_by?: string | null
          receiving_notes?: string | null
          status?: string
          stock_request_id?: string | null
          to_store_id?: string
          updated_at?: string
          vehicle_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dispatch_orders_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dispatch_orders_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "dispatch_orders_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "dispatch_orders_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dispatch_orders_stock_request_id_fkey"
            columns: ["stock_request_id"]
            isOneToOne: false
            referencedRelation: "stock_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dispatch_orders_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dispatch_orders_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "dispatch_orders_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "dispatch_orders_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_analytics_cache: {
        Row: {
          branch_id: string | null
          cache_date: string
          category_id: string | null
          data: Json | null
          id: string
          last_updated: string
          metric_name: string
          metric_type: string
          metric_value: number | null
          store_id: string | null
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          cache_date: string
          category_id?: string | null
          data?: Json | null
          id?: string
          last_updated?: string
          metric_name: string
          metric_type: string
          metric_value?: number | null
          store_id?: string | null
        }
        Update: {
          branch_id?: string | null
          cache_date?: string
          category_id?: string | null
          data?: Json | null
          id?: string
          last_updated?: string
          metric_name?: string
          metric_type?: string
          metric_value?: number | null
          store_id?: string | null
        }
        Relationships: []
      }
      expense_approvals: {
        Row: {
          approval_level: number
          approval_notes: string | null
          approval_status: string
          approved_at: string | null
          approver_id: string | null
          created_at: string
          expense_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          approval_level: number
          approval_notes?: string | null
          approval_status?: string
          approved_at?: string | null
          approver_id?: string | null
          created_at?: string
          expense_id: string
          id?: string
        }
        Update: {
          approval_level?: number
          approval_notes?: string | null
          approval_status?: string
          approved_at?: string | null
          approver_id?: string | null
          created_at?: string
          expense_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_approvals_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_approvals_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_pending_approval"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_approvals_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_recent"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_attachments: {
        Row: {
          created_at: string
          expense_id: string
          file_name: string
          file_path: string
          file_size: number | null
          file_type: string
          id: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expense_id: string
          file_name: string
          file_path: string
          file_size?: number | null
          file_type: string
          id?: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          expense_id?: string
          file_name?: string
          file_path?: string
          file_size?: number | null
          file_type?: string
          id?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expense_attachments_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_attachments_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_pending_approval"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_attachments_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_recent"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_audit_trail: {
        Row: {
          action: string
          approval_notes: string | null
          branch_id: string | null
          created_at: string
          device_info: Json | null
          expense_id: string
          id: string
          ip_address: string | null
          new_value: Json | null
          previous_value: Json | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          approval_notes?: string | null
          branch_id?: string | null
          created_at?: string
          device_info?: Json | null
          expense_id: string
          id?: string
          ip_address?: string | null
          new_value?: Json | null
          previous_value?: Json | null
          user_id: string
        }
        Update: {
          action?: string
          approval_notes?: string | null
          branch_id?: string | null
          created_at?: string
          device_info?: Json | null
          expense_id?: string
          id?: string
          ip_address?: string | null
          new_value?: Json | null
          previous_value?: Json | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_audit_trail_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_audit_trail_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_pending_approval"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_audit_trail_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_recent"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_budgets: {
        Row: {
          alert_threshold: number | null
          branch_id: string | null
          budget_amount: number
          budget_period: string | null
          category_id: string
          created_at: string
          department: string | null
          end_date: string
          id: string
          is_active: boolean | null
          start_date: string
          store_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alert_threshold?: number | null
          branch_id?: string | null
          budget_amount: number
          budget_period?: string | null
          category_id: string
          created_at?: string
          department?: string | null
          end_date: string
          id?: string
          is_active?: boolean | null
          start_date: string
          store_id?: string | null
          updated_at?: string
        }
        Update: {
          alert_threshold?: number | null
          branch_id?: string | null
          budget_amount?: number
          budget_period?: string | null
          category_id?: string
          created_at?: string
          department?: string | null
          end_date?: string
          id?: string
          is_active?: boolean | null
          start_date?: string
          store_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_budgets_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_budgets_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_category_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_categories: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
        }
        Relationships: []
      }
      expenses: {
        Row: {
          amount: number
          approval_status: string | null
          attachments: Json | null
          branch_id: string | null
          category_id: string | null
          created_at: string
          description: string | null
          expense_date: string
          expense_no: string
          id: string
          paid_by: string | null
          payment_method: string | null
          receipt_ref: string | null
          recurrence: Json | null
          recurring: boolean | null
          store_id: string | null
          supplier_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          approval_status?: string | null
          attachments?: Json | null
          branch_id?: string | null
          category_id?: string | null
          created_at?: string
          description?: string | null
          expense_date?: string
          expense_no: string
          id?: string
          paid_by?: string | null
          payment_method?: string | null
          receipt_ref?: string | null
          recurrence?: Json | null
          recurring?: boolean | null
          store_id?: string | null
          supplier_id?: string | null
        }
        Update: {
          amount?: number
          approval_status?: string | null
          attachments?: Json | null
          branch_id?: string | null
          category_id?: string | null
          created_at?: string
          description?: string | null
          expense_date?: string
          expense_no?: string
          id?: string
          paid_by?: string | null
          payment_method?: string | null
          receipt_ref?: string | null
          recurrence?: Json | null
          recurring?: boolean | null
          store_id?: string | null
          supplier_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expenses_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_category_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_performance_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      grn_details: {
        Row: {
          batch_number: string
          created_at: string
          expiry_date: string | null
          grn_id: string
          id: string
          line_total: number
          manufacture_date: string | null
          notes: string | null
          product_id: string
          quantity_damaged: number | null
          quantity_ordered: number
          quantity_received: number
          status: string | null
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          batch_number: string
          created_at?: string
          expiry_date?: string | null
          grn_id: string
          id?: string
          line_total: number
          manufacture_date?: string | null
          notes?: string | null
          product_id: string
          quantity_damaged?: number | null
          quantity_ordered: number
          quantity_received: number
          status?: string | null
          unit_cost: number
        }
        Update: {
          batch_number?: string
          created_at?: string
          expiry_date?: string | null
          grn_id?: string
          id?: string
          line_total?: number
          manufacture_date?: string | null
          notes?: string | null
          product_id?: string
          quantity_damaged?: number | null
          quantity_ordered?: number
          quantity_received?: number
          status?: string | null
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "grn_details_grn_id_fkey"
            columns: ["grn_id"]
            isOneToOne: false
            referencedRelation: "grn_headers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grn_details_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      grn_headers: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string
          delivery_note: string | null
          grn_number: string
          id: string
          inspected_at: string | null
          inspected_by: string | null
          inspection_notes: string | null
          purchase_order_id: string | null
          received_by: string | null
          received_date: string
          status: string
          store_id: string
          supplier_id: string
          supplier_invoice: string | null
          total_items_received: number | null
          total_value: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          delivery_note?: string | null
          grn_number: string
          id?: string
          inspected_at?: string | null
          inspected_by?: string | null
          inspection_notes?: string | null
          purchase_order_id?: string | null
          received_by?: string | null
          received_date: string
          status?: string
          store_id: string
          supplier_id: string
          supplier_invoice?: string | null
          total_items_received?: number | null
          total_value?: number | null
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          delivery_note?: string | null
          grn_number?: string
          id?: string
          inspected_at?: string | null
          inspected_by?: string | null
          inspection_notes?: string | null
          purchase_order_id?: string | null
          received_by?: string | null
          received_date?: string
          status?: string
          store_id?: string
          supplier_id?: string
          supplier_invoice?: string | null
          total_items_received?: number | null
          total_value?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "grn_headers_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grn_headers_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "supplier_payment_aging"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grn_headers_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "supplier_recent_purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grn_headers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grn_headers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "grn_headers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "grn_headers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grn_headers_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_performance_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grn_headers_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_count_items: {
        Row: {
          batch_id: string | null
          count_id: string
          counted_by: string | null
          created_at: string
          id: string
          is_approved: boolean | null
          physical_quantity: number | null
          product_id: string
          system_quantity: number
          variance: number | null
          variance_reason: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          batch_id?: string | null
          count_id: string
          counted_by?: string | null
          created_at?: string
          id?: string
          is_approved?: boolean | null
          physical_quantity?: number | null
          product_id: string
          system_quantity: number
          variance?: number | null
          variance_reason?: string | null
          verified_by?: string | null
        }
        Update: {
          batch_id?: string | null
          count_id?: string
          counted_by?: string | null
          created_at?: string
          id?: string
          is_approved?: boolean | null
          physical_quantity?: number | null
          product_id?: string
          system_quantity?: number
          variance?: number | null
          variance_reason?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_count_items_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "product_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_count_items_count_id_fkey"
            columns: ["count_id"]
            isOneToOne: false
            referencedRelation: "inventory_counts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_count_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_counts: {
        Row: {
          accuracy_percentage: number | null
          approved_by: string | null
          completed_by: string | null
          count_date: string
          count_number: string
          count_type: string
          created_at: string
          id: string
          notes: string | null
          shortage_value: number | null
          started_by: string | null
          status: string
          store_id: string
          surplus_value: number | null
          total_items: number | null
          total_value_variance: number | null
          total_variance: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accuracy_percentage?: number | null
          approved_by?: string | null
          completed_by?: string | null
          count_date: string
          count_number: string
          count_type?: string
          created_at?: string
          id?: string
          notes?: string | null
          shortage_value?: number | null
          started_by?: string | null
          status?: string
          store_id: string
          surplus_value?: number | null
          total_items?: number | null
          total_value_variance?: number | null
          total_variance?: number | null
          updated_at?: string
        }
        Update: {
          accuracy_percentage?: number | null
          approved_by?: string | null
          completed_by?: string | null
          count_date?: string
          count_number?: string
          count_type?: string
          created_at?: string
          id?: string
          notes?: string | null
          shortage_value?: number | null
          started_by?: string | null
          status?: string
          store_id?: string
          surplus_value?: number | null
          total_items?: number | null
          total_value_variance?: number | null
          total_variance?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_counts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_counts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "inventory_counts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "inventory_counts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_valuation: {
        Row: {
          cogs: number | null
          created_at: string
          dead_stock_value: number | null
          expired_stock_value: number | null
          gross_margin: number | null
          id: string
          store_id: string
          total_inventory_value: number
          unrealized_stock_value: number | null
          updated_at: string
          valuation_date: string
          valuation_method: string
        }
        ComputedFields: never
        Insert: {
          cogs?: number | null
          created_at?: string
          dead_stock_value?: number | null
          expired_stock_value?: number | null
          gross_margin?: number | null
          id?: string
          store_id: string
          total_inventory_value: number
          unrealized_stock_value?: number | null
          updated_at?: string
          valuation_date: string
          valuation_method?: string
        }
        Update: {
          cogs?: number | null
          created_at?: string
          dead_stock_value?: number | null
          expired_stock_value?: number | null
          gross_margin?: number | null
          id?: string
          store_id?: string
          total_inventory_value?: number
          unrealized_stock_value?: number | null
          updated_at?: string
          valuation_date?: string
          valuation_method?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_valuation_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_valuation_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "inventory_valuation_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "inventory_valuation_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      loss_analysis: {
        Row: {
          amount: number
          branch_id: string | null
          created_at: string
          description: string | null
          id: string
          loss_category: string
          notes: string | null
          percentage_of_total: number | null
          profit_loss_statement_id: string | null
          reference_invoice: string | null
          related_customer_id: string | null
          related_product_id: string | null
          transaction_date: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          branch_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          loss_category: string
          notes?: string | null
          percentage_of_total?: number | null
          profit_loss_statement_id?: string | null
          reference_invoice?: string | null
          related_customer_id?: string | null
          related_product_id?: string | null
          transaction_date: string
          updated_at?: string
        }
        Update: {
          amount?: number
          branch_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          loss_category?: string
          notes?: string | null
          percentage_of_total?: number | null
          profit_loss_statement_id?: string | null
          reference_invoice?: string | null
          related_customer_id?: string | null
          related_product_id?: string | null
          transaction_date?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "loss_analysis_profit_loss_statement_id_fkey"
            columns: ["profit_loss_statement_id"]
            isOneToOne: false
            referencedRelation: "profit_loss_statements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loss_analysis_related_customer_id_fkey"
            columns: ["related_customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loss_analysis_related_product_id_fkey"
            columns: ["related_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      low_stock_alerts: {
        Row: {
          alert_date: string
          alert_type: string
          created_at: string
          current_quantity: number | null
          id: string
          is_resolved: boolean | null
          product_id: string
          recommended_order_qty: number | null
          resolution_notes: string | null
          resolved_date: string | null
          store_id: string
          threshold_quantity: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alert_date: string
          alert_type?: string
          created_at?: string
          current_quantity?: number | null
          id?: string
          is_resolved?: boolean | null
          product_id: string
          recommended_order_qty?: number | null
          resolution_notes?: string | null
          resolved_date?: string | null
          store_id: string
          threshold_quantity?: number | null
          updated_at?: string
        }
        Update: {
          alert_date?: string
          alert_type?: string
          created_at?: string
          current_quantity?: number | null
          id?: string
          is_resolved?: boolean | null
          product_id?: string
          recommended_order_qty?: number | null
          resolution_notes?: string | null
          resolved_date?: string | null
          store_id?: string
          threshold_quantity?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "low_stock_alerts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "low_stock_alerts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "low_stock_alerts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "low_stock_alerts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "low_stock_alerts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      mpesa_stk_callbacks: {
        Row: {
          amount: number | null
          balance_transaction_id: string | null
          checkout_request_id: string | null
          created_at: string
          id: string
          merchant_request_id: string | null
          mpesa_receipt_number: string | null
          phone_number: string | null
          request_body: Json | null
          response_code: string | null
          response_message: string | null
          result_code: string | null
          result_desc: string | null
          stk_request_id: string | null
          transaction_date: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          balance_transaction_id?: string | null
          checkout_request_id?: string | null
          created_at?: string
          id?: string
          merchant_request_id?: string | null
          mpesa_receipt_number?: string | null
          phone_number?: string | null
          request_body?: Json | null
          response_code?: string | null
          response_message?: string | null
          result_code?: string | null
          result_desc?: string | null
          stk_request_id?: string | null
          transaction_date?: string | null
        }
        Update: {
          amount?: number | null
          balance_transaction_id?: string | null
          checkout_request_id?: string | null
          created_at?: string
          id?: string
          merchant_request_id?: string | null
          mpesa_receipt_number?: string | null
          phone_number?: string | null
          request_body?: Json | null
          response_code?: string | null
          response_message?: string | null
          result_code?: string | null
          result_desc?: string | null
          stk_request_id?: string | null
          transaction_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mpesa_stk_callbacks_stk_request_id_fkey"
            columns: ["stk_request_id"]
            isOneToOne: false
            referencedRelation: "mpesa_stk_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      mpesa_stk_requests: {
        Row: {
          amount: number
          amount_received: number | null
          branch_id: string | null
          cashier_id: string | null
          checkout_request_id: string
          confirmed_at: string | null
          created_at: string
          error_message: string | null
          id: string
          initiated_at: string
          merchant_request_id: string | null
          payment_method: string | null
          phone_number: string
          reference_number: string
          sale_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          amount_received?: number | null
          branch_id?: string | null
          cashier_id?: string | null
          checkout_request_id: string
          confirmed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          initiated_at?: string
          merchant_request_id?: string | null
          payment_method?: string | null
          phone_number: string
          reference_number: string
          sale_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          amount_received?: number | null
          branch_id?: string | null
          cashier_id?: string | null
          checkout_request_id?: string
          confirmed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          initiated_at?: string
          merchant_request_id?: string | null
          payment_method?: string | null
          phone_number?: string
          reference_number?: string
          sale_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mpesa_stk_requests_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mpesa_stk_requests_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      offline_queue: {
        Row: {
          action_type: string
          attempts: number | null
          created_at: string
          device_id: string | null
          id: string
          last_error: string | null
          payload: NonNullable<Json>
          status: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action_type: string
          attempts?: number | null
          created_at?: string
          device_id?: string | null
          id?: string
          last_error?: string | null
          payload: NonNullable<Json>
          status?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          action_type?: string
          attempts?: number | null
          created_at?: string
          device_id?: string | null
          id?: string
          last_error?: string | null
          payload?: NonNullable<Json>
          status?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount: number
          created_at: string
          id: string
          method: string
          mpesa_status: string | null
          received_by: string | null
          reference: string | null
          sale_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          id?: string
          method?: string
          mpesa_status?: string | null
          received_by?: string | null
          reference?: string | null
          sale_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          method?: string
          mpesa_status?: string | null
          received_by?: string | null
          reference?: string | null
          sale_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      petty_cash: {
        Row: {
          branch_id: string | null
          cash_period_date: string
          closed_at: string | null
          closed_by: string | null
          closing_balance: number | null
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          opening_balance: number
          status: string | null
          store_id: string | null
          updated_at: string
          variance: number | null
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          cash_period_date: string
          closed_at?: string | null
          closed_by?: string | null
          closing_balance?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          opening_balance?: number
          status?: string | null
          store_id?: string | null
          updated_at?: string
          variance?: number | null
        }
        Update: {
          branch_id?: string | null
          cash_period_date?: string
          closed_at?: string | null
          closed_by?: string | null
          closing_balance?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          opening_balance?: number
          status?: string | null
          store_id?: string | null
          updated_at?: string
          variance?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "petty_cash_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "petty_cash_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "petty_cash_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      petty_cash_transactions: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          description: string | null
          expense_id: string | null
          id: string
          petty_cash_id: string
          transaction_type: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          description?: string | null
          expense_id?: string | null
          id?: string
          petty_cash_id: string
          transaction_type: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          description?: string | null
          expense_id?: string | null
          id?: string
          petty_cash_id?: string
          transaction_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "petty_cash_transactions_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_transactions_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_pending_approval"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_transactions_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses_recent"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "petty_cash_transactions_petty_cash_id_fkey"
            columns: ["petty_cash_id"]
            isOneToOne: false
            referencedRelation: "petty_cash"
            referencedColumns: ["id"]
          },
        ]
      }
      product_batches: {
        Row: {
          batch_number: string
          bin_id: string | null
          cost_price: number
          created_at: string
          created_by: string | null
          expiry_date: string | null
          grn_id: string | null
          id: string
          manufacture_date: string | null
          notes: string | null
          product_id: string
          purchase_order_id: string | null
          receiving_date: string
          remaining_quantity: number
          status: string
          supplier_id: string | null
          total_quantity: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          batch_number: string
          bin_id?: string | null
          cost_price: number
          created_at?: string
          created_by?: string | null
          expiry_date?: string | null
          grn_id?: string | null
          id?: string
          manufacture_date?: string | null
          notes?: string | null
          product_id: string
          purchase_order_id?: string | null
          receiving_date: string
          remaining_quantity?: number
          status?: string
          supplier_id?: string | null
          total_quantity: number
          updated_at?: string
        }
        Update: {
          batch_number?: string
          bin_id?: string | null
          cost_price?: number
          created_at?: string
          created_by?: string | null
          expiry_date?: string | null
          grn_id?: string | null
          id?: string
          manufacture_date?: string | null
          notes?: string | null
          product_id?: string
          purchase_order_id?: string | null
          receiving_date?: string
          remaining_quantity?: number
          status?: string
          supplier_id?: string | null
          total_quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_batches_bin_id_fkey"
            columns: ["bin_id"]
            isOneToOne: false
            referencedRelation: "warehouse_bins"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_batches_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_batches_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_performance_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_batches_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      product_categories: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      product_stock: {
        Row: {
          branch_id: string | null
          id: string
          product_id: string
          quantity: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          id?: string
          product_id: string
          quantity?: number
          updated_at?: string
        }
        Update: {
          branch_id?: string | null
          id?: string
          product_id?: string
          quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          barcode: string | null
          category_id: string | null
          cost_price: number
          created_at: string
          description: string | null
          id: string
          image_url: string | null
          is_active: boolean
          name: string
          pack_size: number
          reorder_level: number
          selling_price: number
          sku: string | null
          unit: Database["public"]["Enums"]["product_unit"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          barcode?: string | null
          category_id?: string | null
          cost_price?: number
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name: string
          pack_size?: number
          reorder_level?: number
          selling_price?: number
          sku?: string | null
          unit?: Database["public"]["Enums"]["product_unit"]
          updated_at?: string
        }
        Update: {
          barcode?: string | null
          category_id?: string | null
          cost_price?: number
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name?: string
          pack_size?: number
          reorder_level?: number
          selling_price?: number
          sku?: string | null
          unit?: Database["public"]["Enums"]["product_unit"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          admin_pin: string | null
          branch_id: string | null
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          is_active: boolean
          last_login_at: string | null
          national_id: string | null
          phone: string | null
          photo_url: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admin_pin?: string | null
          branch_id?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          id: string
          is_active?: boolean
          last_login_at?: string | null
          national_id?: string | null
          phone?: string | null
          photo_url?: string | null
          updated_at?: string
        }
        Update: {
          admin_pin?: string | null
          branch_id?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          is_active?: boolean
          last_login_at?: string | null
          national_id?: string | null
          phone?: string | null
          photo_url?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      profit_analysis: {
        Row: {
          cost: number
          created_at: string
          gross_profit: number
          id: string
          period_end: string
          period_start: string
          profit_loss_statement_id: string | null
          profit_margin_percent: number | null
          profit_source: string
          quantity_sold: number | null
          revenue: number
          source_id: string | null
          source_name: string
        }
        ComputedFields: never
        Insert: {
          cost: number
          created_at?: string
          gross_profit: number
          id?: string
          period_end: string
          period_start: string
          profit_loss_statement_id?: string | null
          profit_margin_percent?: number | null
          profit_source: string
          quantity_sold?: number | null
          revenue: number
          source_id?: string | null
          source_name: string
        }
        Update: {
          cost?: number
          created_at?: string
          gross_profit?: number
          id?: string
          period_end?: string
          period_start?: string
          profit_loss_statement_id?: string | null
          profit_margin_percent?: number | null
          profit_source?: string
          quantity_sold?: number | null
          revenue?: number
          source_id?: string | null
          source_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "profit_analysis_profit_loss_statement_id_fkey"
            columns: ["profit_loss_statement_id"]
            isOneToOne: false
            referencedRelation: "profit_loss_statements"
            referencedColumns: ["id"]
          },
        ]
      }
      profit_loss_statements: {
        Row: {
          analysis_data: Json | null
          bank_charges: number | null
          branch_id: string | null
          cash_sales: number | null
          cleaning_expenses: number | null
          closing_inventory: number | null
          cost_of_goods_sold: number
          created_at: string
          created_by: string | null
          credit_write_offs: number | null
          damaged_stock_loss: number | null
          electricity_expenses: number | null
          expired_stock_loss: number | null
          fuel_expenses: number | null
          gross_margin_percent: number | null
          gross_profit: number
          gross_sales: number
          hosting_expenses: number | null
          id: string
          insurance_expenses: number | null
          internet_expenses: number | null
          inventory_shrinkage: number | null
          marketing_expenses: number | null
          mpesa_sales: number | null
          net_margin_percent: number | null
          net_profit: number
          opening_inventory: number | null
          operating_margin_percent: number | null
          operating_profit: number
          other_expenses: number | null
          other_income: number | null
          other_sales: number | null
          period_end: string
          period_start: string
          period_type: string
          purchases: number | null
          rent_expenses: number | null
          repairs_expenses: number | null
          salaries_expenses: number | null
          security_expenses: number | null
          software_expenses: number | null
          statement_date: string
          supplies_expenses: number | null
          tax_expenses: number | null
          total_discounts: number | null
          total_losses: number | null
          total_operating_expenses: number
          total_returns: number | null
          total_revenue: number
          updated_at: string
          water_expenses: number | null
        }
        ComputedFields: never
        Insert: {
          analysis_data?: Json | null
          bank_charges?: number | null
          branch_id?: string | null
          cash_sales?: number | null
          cleaning_expenses?: number | null
          closing_inventory?: number | null
          cost_of_goods_sold?: number
          created_at?: string
          created_by?: string | null
          credit_write_offs?: number | null
          damaged_stock_loss?: number | null
          electricity_expenses?: number | null
          expired_stock_loss?: number | null
          fuel_expenses?: number | null
          gross_margin_percent?: number | null
          gross_profit?: number
          gross_sales?: number
          hosting_expenses?: number | null
          id?: string
          insurance_expenses?: number | null
          internet_expenses?: number | null
          inventory_shrinkage?: number | null
          marketing_expenses?: number | null
          mpesa_sales?: number | null
          net_margin_percent?: number | null
          net_profit?: number
          opening_inventory?: number | null
          operating_margin_percent?: number | null
          operating_profit?: number
          other_expenses?: number | null
          other_income?: number | null
          other_sales?: number | null
          period_end: string
          period_start: string
          period_type: string
          purchases?: number | null
          rent_expenses?: number | null
          repairs_expenses?: number | null
          salaries_expenses?: number | null
          security_expenses?: number | null
          software_expenses?: number | null
          statement_date: string
          supplies_expenses?: number | null
          tax_expenses?: number | null
          total_discounts?: number | null
          total_losses?: number | null
          total_operating_expenses?: number
          total_returns?: number | null
          total_revenue?: number
          updated_at?: string
          water_expenses?: number | null
        }
        Update: {
          analysis_data?: Json | null
          bank_charges?: number | null
          branch_id?: string | null
          cash_sales?: number | null
          cleaning_expenses?: number | null
          closing_inventory?: number | null
          cost_of_goods_sold?: number
          created_at?: string
          created_by?: string | null
          credit_write_offs?: number | null
          damaged_stock_loss?: number | null
          electricity_expenses?: number | null
          expired_stock_loss?: number | null
          fuel_expenses?: number | null
          gross_margin_percent?: number | null
          gross_profit?: number
          gross_sales?: number
          hosting_expenses?: number | null
          id?: string
          insurance_expenses?: number | null
          internet_expenses?: number | null
          inventory_shrinkage?: number | null
          marketing_expenses?: number | null
          mpesa_sales?: number | null
          net_margin_percent?: number | null
          net_profit?: number
          opening_inventory?: number | null
          operating_margin_percent?: number | null
          operating_profit?: number
          other_expenses?: number | null
          other_income?: number | null
          other_sales?: number | null
          period_end?: string
          period_start?: string
          period_type?: string
          purchases?: number | null
          rent_expenses?: number | null
          repairs_expenses?: number | null
          salaries_expenses?: number | null
          security_expenses?: number | null
          software_expenses?: number | null
          statement_date?: string
          supplies_expenses?: number | null
          tax_expenses?: number | null
          total_discounts?: number | null
          total_losses?: number | null
          total_operating_expenses?: number
          total_returns?: number | null
          total_revenue?: number
          updated_at?: string
          water_expenses?: number | null
        }
        Relationships: []
      }
      purchase_items: {
        Row: {
          batch_number: string | null
          id: string
          product_id: string | null
          purchase_id: string
          quantity: number
          subtotal: number
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          batch_number?: string | null
          id?: string
          product_id?: string | null
          purchase_id: string
          quantity: number
          subtotal: number
          unit_cost: number
        }
        Update: {
          batch_number?: string | null
          id?: string
          product_id?: string | null
          purchase_id?: string
          quantity?: number
          subtotal?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_items_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_items_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "supplier_payment_aging"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_items_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "supplier_recent_purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_order_items: {
        Row: {
          created_at: string
          id: string
          product_id: string
          purchase_order_id: string
          quantity: number
          received_qty: number
          subtotal: number
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          product_id: string
          purchase_order_id: string
          quantity: number
          received_qty?: number
          subtotal?: number
          unit_cost: number
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string
          purchase_order_id?: string
          quantity?: number
          received_qty?: number
          subtotal?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_orders: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          expected_date: string | null
          id: string
          notes: string | null
          order_date: string
          order_no: string
          received_date: string | null
          status: Database["public"]["Enums"]["purchase_status"]
          subtotal: number
          supplier_id: string
          tax: number
          total: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          expected_date?: string | null
          id?: string
          notes?: string | null
          order_date?: string
          order_no: string
          received_date?: string | null
          status?: Database["public"]["Enums"]["purchase_status"]
          subtotal?: number
          supplier_id: string
          tax?: number
          total?: number
          updated_at?: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          expected_date?: string | null
          id?: string
          notes?: string | null
          order_date?: string
          order_no?: string
          received_date?: string | null
          status?: Database["public"]["Enums"]["purchase_status"]
          subtotal?: number
          supplier_id?: string
          tax?: number
          total?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_orders_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_payments: {
        Row: {
          amount: number
          created_at: string
          id: string
          method: string
          purchase_id: string | null
          received_by: string | null
          reference: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          id?: string
          method: string
          purchase_id?: string | null
          received_by?: string | null
          reference?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          method?: string
          purchase_id?: string | null
          received_by?: string | null
          reference?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_payments_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_payments_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "supplier_payment_aging"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_payments_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "supplier_recent_purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      purchases: {
        Row: {
          amount_paid: number | null
          balance_due: number | null
          branch_id: string | null
          created_at: string
          due_date: string | null
          id: string
          invoice_no: string | null
          payment_status: string | null
          purchase_no: string
          received_by: string | null
          store_id: string | null
          subtotal: number | null
          supplier_id: string | null
          tax: number | null
          total: number | null
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number | null
          balance_due?: number | null
          branch_id?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          invoice_no?: string | null
          payment_status?: string | null
          purchase_no: string
          received_by?: string | null
          store_id?: string | null
          subtotal?: number | null
          supplier_id?: string | null
          tax?: number | null
          total?: number | null
        }
        Update: {
          amount_paid?: number | null
          balance_due?: number | null
          branch_id?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          invoice_no?: string | null
          payment_status?: string | null
          purchase_no?: string
          received_by?: string | null
          store_id?: string | null
          subtotal?: number | null
          supplier_id?: string | null
          tax?: number | null
          total?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "purchases_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "purchases_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "purchases_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_performance_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      recurring_expenses: {
        Row: {
          amount: number
          branch_id: string | null
          category_id: string
          created_at: string
          created_by: string | null
          description: string | null
          end_date: string | null
          frequency: string
          frequency_interval: number | null
          id: string
          is_active: boolean | null
          last_generated: string | null
          next_due: string | null
          payment_method: string | null
          start_date: string
          store_id: string | null
          supplier_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          branch_id?: string | null
          category_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          end_date?: string | null
          frequency: string
          frequency_interval?: number | null
          id?: string
          is_active?: boolean | null
          last_generated?: string | null
          next_due?: string | null
          payment_method?: string | null
          start_date: string
          store_id?: string | null
          supplier_id?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          branch_id?: string | null
          category_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          end_date?: string | null
          frequency?: string
          frequency_interval?: number | null
          id?: string
          is_active?: boolean | null
          last_generated?: string | null
          next_due?: string | null
          payment_method?: string | null
          start_date?: string
          store_id?: string | null
          supplier_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "recurring_expenses_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_expenses_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_category_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "recurring_expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "recurring_expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_expenses_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_performance_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_expenses_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      report_exports: {
        Row: {
          created_at: string
          export_date: string
          export_format: string
          export_type: string
          exported_by: string | null
          file_name: string
          file_path: string
          file_size: number | null
          filters_applied: Json | null
          id: string
          report_data: Json | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          export_date?: string
          export_format: string
          export_type: string
          exported_by?: string | null
          file_name: string
          file_path: string
          file_size?: number | null
          filters_applied?: Json | null
          id?: string
          report_data?: Json | null
        }
        Update: {
          created_at?: string
          export_date?: string
          export_format?: string
          export_type?: string
          exported_by?: string | null
          file_name?: string
          file_path?: string
          file_size?: number | null
          filters_applied?: Json | null
          id?: string
          report_data?: Json | null
        }
        Relationships: []
      }
      sale_items: {
        Row: {
          cost_price: number
          created_at: string
          id: string
          product_id: string
          product_name: string
          quantity: number
          sale_id: string
          subtotal: number
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          cost_price?: number
          created_at?: string
          id?: string
          product_id: string
          product_name: string
          quantity: number
          sale_id: string
          subtotal: number
          unit_price: number
        }
        Update: {
          cost_price?: number
          created_at?: string
          id?: string
          product_id?: string
          product_name?: string
          quantity?: number
          sale_id?: string
          subtotal?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "sale_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_items_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
        ]
      }
      sales: {
        Row: {
          amount_paid: number
          balance_due: number
          branch_id: string | null
          cashier_id: string
          created_at: string
          customer_id: string | null
          discount: number
          id: string
          notes: string | null
          payment_status: string
          receipt_no: string
          sale_type: Database["public"]["Enums"]["sale_type"]
          shift_id: string | null
          subtotal: number
          tax: number
          total: number
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number
          balance_due?: number
          branch_id?: string | null
          cashier_id: string
          created_at?: string
          customer_id?: string | null
          discount?: number
          id?: string
          notes?: string | null
          payment_status?: string
          receipt_no: string
          sale_type?: Database["public"]["Enums"]["sale_type"]
          shift_id?: string | null
          subtotal?: number
          tax?: number
          total?: number
        }
        Update: {
          amount_paid?: number
          balance_due?: number
          branch_id?: string | null
          cashier_id?: string
          created_at?: string
          customer_id?: string | null
          discount?: number
          id?: string
          notes?: string | null
          payment_status?: string
          receipt_no?: string
          sale_type?: Database["public"]["Enums"]["sale_type"]
          shift_id?: string | null
          subtotal?: number
          tax?: number
          total?: number
        }
        Relationships: [
          {
            foreignKeyName: "sales_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_reports_cache: {
        Row: {
          branch_id: string | null
          cancelled_count: number | null
          cash_sales: number | null
          cashier_id: string | null
          cost_of_goods_sold: number | null
          created_at: string
          credit_count: number | null
          credit_sales: number | null
          customers_on_credit: number | null
          data: Json | null
          discounted_count: number | null
          gross_margin_percent: number | null
          gross_profit: number | null
          id: string
          last_updated: string
          mpesa_sales: number | null
          new_customers: number | null
          paid_credit_sales: number | null
          report_date: string
          report_type: string
          returned_count: number | null
          returning_customers: number | null
          shop_id: string | null
          total_cancelled: number | null
          total_discount: number | null
          total_returned: number | null
          total_sales: number | null
          total_tax: number | null
          transaction_count: number | null
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          cancelled_count?: number | null
          cash_sales?: number | null
          cashier_id?: string | null
          cost_of_goods_sold?: number | null
          created_at?: string
          credit_count?: number | null
          credit_sales?: number | null
          customers_on_credit?: number | null
          data?: Json | null
          discounted_count?: number | null
          gross_margin_percent?: number | null
          gross_profit?: number | null
          id?: string
          last_updated?: string
          mpesa_sales?: number | null
          new_customers?: number | null
          paid_credit_sales?: number | null
          report_date: string
          report_type: string
          returned_count?: number | null
          returning_customers?: number | null
          shop_id?: string | null
          total_cancelled?: number | null
          total_discount?: number | null
          total_returned?: number | null
          total_sales?: number | null
          total_tax?: number | null
          transaction_count?: number | null
        }
        Update: {
          branch_id?: string | null
          cancelled_count?: number | null
          cash_sales?: number | null
          cashier_id?: string | null
          cost_of_goods_sold?: number | null
          created_at?: string
          credit_count?: number | null
          credit_sales?: number | null
          customers_on_credit?: number | null
          data?: Json | null
          discounted_count?: number | null
          gross_margin_percent?: number | null
          gross_profit?: number | null
          id?: string
          last_updated?: string
          mpesa_sales?: number | null
          new_customers?: number | null
          paid_credit_sales?: number | null
          report_date?: string
          report_type?: string
          returned_count?: number | null
          returning_customers?: number | null
          shop_id?: string | null
          total_cancelled?: number | null
          total_discount?: number | null
          total_returned?: number | null
          total_sales?: number | null
          total_tax?: number | null
          transaction_count?: number | null
        }
        Relationships: []
      }
      scheduled_reports: {
        Row: {
          created_at: string
          created_by: string | null
          delivery_method: string
          filters: Json | null
          frequency: string
          id: string
          is_active: boolean | null
          last_generated_at: string | null
          name: string
          next_scheduled_at: string | null
          recipient_email: string | null
          recipient_user_id: string | null
          report_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          delivery_method: string
          filters?: Json | null
          frequency: string
          id?: string
          is_active?: boolean | null
          last_generated_at?: string | null
          name: string
          next_scheduled_at?: string | null
          recipient_email?: string | null
          recipient_user_id?: string | null
          report_type: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          delivery_method?: string
          filters?: Json | null
          frequency?: string
          id?: string
          is_active?: boolean | null
          last_generated_at?: string | null
          name?: string
          next_scheduled_at?: string | null
          recipient_email?: string | null
          recipient_user_id?: string | null
          report_type?: string
          updated_at?: string
        }
        Relationships: []
      }
      shifts: {
        Row: {
          branch_id: string | null
          cashier_id: string
          closed_at: string | null
          closing_cash: number | null
          created_at: string
          expected_cash: number
          id: string
          notes: string | null
          opened_at: string
          opening_cash: number
          status: Database["public"]["Enums"]["shift_status"]
          total_card: number
          total_cash: number
          total_credit: number
          total_mpesa: number
          total_sales: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          cashier_id: string
          closed_at?: string | null
          closing_cash?: number | null
          created_at?: string
          expected_cash?: number
          id?: string
          notes?: string | null
          opened_at?: string
          opening_cash?: number
          status?: Database["public"]["Enums"]["shift_status"]
          total_card?: number
          total_cash?: number
          total_credit?: number
          total_mpesa?: number
          total_sales?: number
          updated_at?: string
        }
        Update: {
          branch_id?: string | null
          cashier_id?: string
          closed_at?: string | null
          closing_cash?: number | null
          created_at?: string
          expected_cash?: number
          id?: string
          notes?: string | null
          opened_at?: string
          opening_cash?: number
          status?: Database["public"]["Enums"]["shift_status"]
          total_card?: number
          total_cash?: number
          total_credit?: number
          total_mpesa?: number
          total_sales?: number
          updated_at?: string
        }
        Relationships: []
      }
      stock_adjustments: {
        Row: {
          adjustment_number: string
          adjustment_type: string
          approval_status: string | null
          approved_at: string | null
          approved_by: string | null
          batch_id: string | null
          created_at: string
          created_by: string | null
          id: string
          product_id: string
          quantity_adjusted: number
          reason_details: string
          store_id: string
          supporting_document: string | null
          updated_at: string
          value_adjusted: number | null
        }
        ComputedFields: never
        Insert: {
          adjustment_number: string
          adjustment_type?: string
          approval_status?: string | null
          approved_at?: string | null
          approved_by?: string | null
          batch_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          product_id: string
          quantity_adjusted: number
          reason_details: string
          store_id: string
          supporting_document?: string | null
          updated_at?: string
          value_adjusted?: number | null
        }
        Update: {
          adjustment_number?: string
          adjustment_type?: string
          approval_status?: string | null
          approved_at?: string | null
          approved_by?: string | null
          batch_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          product_id?: string
          quantity_adjusted?: number
          reason_details?: string
          store_id?: string
          supporting_document?: string | null
          updated_at?: string
          value_adjusted?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_adjustments_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "product_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_adjustments_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_adjustments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_adjustments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "stock_adjustments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "stock_adjustments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          approval_status: string | null
          approved_by: string | null
          batch_number: string | null
          branch_id: string | null
          created_at: string
          device_info: Json | null
          from_store_id: string | null
          id: string
          movement_type: string
          notes: string | null
          performed_by: string | null
          product_id: string | null
          quantity: number
          reason: string | null
          reference: string | null
          to_store_id: string | null
          transaction_no: string
          unit_cost: number | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          approval_status?: string | null
          approved_by?: string | null
          batch_number?: string | null
          branch_id?: string | null
          created_at?: string
          device_info?: Json | null
          from_store_id?: string | null
          id?: string
          movement_type: string
          notes?: string | null
          performed_by?: string | null
          product_id?: string | null
          quantity: number
          reason?: string | null
          reference?: string | null
          to_store_id?: string | null
          transaction_no?: string
          unit_cost?: number | null
          user_id?: string | null
        }
        Update: {
          approval_status?: string | null
          approved_by?: string | null
          batch_number?: string | null
          branch_id?: string | null
          created_at?: string
          device_info?: Json | null
          from_store_id?: string | null
          id?: string
          movement_type?: string
          notes?: string | null
          performed_by?: string | null
          product_id?: string | null
          quantity?: number
          reason?: string | null
          reference?: string | null
          to_store_id?: string | null
          transaction_no?: string
          unit_cost?: number | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "stock_movements_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "stock_movements_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "stock_movements_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "stock_movements_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements_test: {
        Row: {
          created_at: string
          id: string
          transaction_no: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          transaction_no: string
        }
        Update: {
          created_at?: string
          id?: string
          transaction_no?: string
        }
        Relationships: []
      }
      stock_request_items: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          product_id: string
          quantity_approved: number | null
          quantity_dispatched: number | null
          quantity_requested: number
          status: string | null
          stock_request_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          product_id: string
          quantity_approved?: number | null
          quantity_dispatched?: number | null
          quantity_requested: number
          status?: string | null
          stock_request_id: string
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          product_id?: string
          quantity_approved?: number | null
          quantity_dispatched?: number | null
          quantity_requested?: number
          status?: string | null
          stock_request_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_request_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_request_items_stock_request_id_fkey"
            columns: ["stock_request_id"]
            isOneToOne: false
            referencedRelation: "stock_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_requests: {
        Row: {
          approval_notes: string | null
          approved_at: string | null
          approved_by: string | null
          created_at: string
          expected_date: string | null
          from_store_id: string
          id: string
          notes: string | null
          priority: string | null
          reason: string | null
          request_number: string
          request_type: string
          requested_by: string
          requested_date: string
          status: string
          to_store_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approval_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          expected_date?: string | null
          from_store_id: string
          id?: string
          notes?: string | null
          priority?: string | null
          reason?: string | null
          request_number: string
          request_type?: string
          requested_by: string
          requested_date: string
          status?: string
          to_store_id: string
          updated_at?: string
        }
        Update: {
          approval_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          expected_date?: string | null
          from_store_id?: string
          id?: string
          notes?: string | null
          priority?: string | null
          reason?: string | null
          request_number?: string
          request_type?: string
          requested_by?: string
          requested_date?: string
          status?: string
          to_store_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_requests_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_requests_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "stock_requests_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "stock_requests_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_requests_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_requests_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "stock_requests_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "stock_requests_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_daily_summary: {
        Row: {
          available_stock: number | null
          created_at: string
          damaged_stock: number | null
          expired_stock: number | null
          fast_moving_items: number | null
          id: string
          incoming_stock: number | null
          inventory_value: number | null
          low_stock_count: number | null
          out_of_stock_count: number | null
          outgoing_stock: number | null
          pending_approvals: number | null
          pending_purchases: number | null
          pending_transfers: number | null
          reserved_stock: number | null
          slow_moving_items: number | null
          store_id: string
          summary_date: string
          todays_dispatches: number | null
          todays_receipts: number | null
          total_products: number | null
          total_stock_units: number | null
          turnover_rate: number | null
        }
        ComputedFields: never
        Insert: {
          available_stock?: number | null
          created_at?: string
          damaged_stock?: number | null
          expired_stock?: number | null
          fast_moving_items?: number | null
          id?: string
          incoming_stock?: number | null
          inventory_value?: number | null
          low_stock_count?: number | null
          out_of_stock_count?: number | null
          outgoing_stock?: number | null
          pending_approvals?: number | null
          pending_purchases?: number | null
          pending_transfers?: number | null
          reserved_stock?: number | null
          slow_moving_items?: number | null
          store_id: string
          summary_date: string
          todays_dispatches?: number | null
          todays_receipts?: number | null
          total_products?: number | null
          total_stock_units?: number | null
          turnover_rate?: number | null
        }
        Update: {
          available_stock?: number | null
          created_at?: string
          damaged_stock?: number | null
          expired_stock?: number | null
          fast_moving_items?: number | null
          id?: string
          incoming_stock?: number | null
          inventory_value?: number | null
          low_stock_count?: number | null
          out_of_stock_count?: number | null
          outgoing_stock?: number | null
          pending_approvals?: number | null
          pending_purchases?: number | null
          pending_transfers?: number | null
          reserved_stock?: number | null
          slow_moving_items?: number | null
          store_id?: string
          summary_date?: string
          todays_dispatches?: number | null
          todays_receipts?: number | null
          total_products?: number | null
          total_stock_units?: number | null
          turnover_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "store_daily_summary_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_daily_summary_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "store_daily_summary_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "store_daily_summary_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_keeper_login_history: {
        Row: {
          created_at: string
          device_info: string | null
          duration_minutes: number | null
          id: string
          ip_address: string | null
          login_time: string
          logout_time: string | null
          store_keeper_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_info?: string | null
          duration_minutes?: number | null
          id?: string
          ip_address?: string | null
          login_time: string
          logout_time?: string | null
          store_keeper_id: string
        }
        Update: {
          created_at?: string
          device_info?: string | null
          duration_minutes?: number | null
          id?: string
          ip_address?: string | null
          login_time?: string
          logout_time?: string | null
          store_keeper_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_keeper_login_history_store_keeper_id_fkey"
            columns: ["store_keeper_id"]
            isOneToOne: false
            referencedRelation: "store_keepers"
            referencedColumns: ["id"]
          },
        ]
      }
      store_keepers: {
        Row: {
          created_at: string
          dispatch_accuracy_pct: number | null
          employee_number: string | null
          id: string
          inventory_accuracy_pct: number | null
          is_active: boolean | null
          national_id: string | null
          performance_score: number | null
          photo_url: string | null
          receiving_accuracy_pct: number | null
          shift: string | null
          stock_counts_completed: number | null
          store_id: string
          transfers_processed: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dispatch_accuracy_pct?: number | null
          employee_number?: string | null
          id?: string
          inventory_accuracy_pct?: number | null
          is_active?: boolean | null
          national_id?: string | null
          performance_score?: number | null
          photo_url?: string | null
          receiving_accuracy_pct?: number | null
          shift?: string | null
          stock_counts_completed?: number | null
          store_id: string
          transfers_processed?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          dispatch_accuracy_pct?: number | null
          employee_number?: string | null
          id?: string
          inventory_accuracy_pct?: number | null
          is_active?: boolean | null
          national_id?: string | null
          performance_score?: number | null
          photo_url?: string | null
          receiving_accuracy_pct?: number | null
          shift?: string | null
          stock_counts_completed?: number | null
          store_id?: string
          transfers_processed?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_keepers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_keepers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "store_keepers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "store_keepers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      stores: {
        Row: {
          address: string | null
          branch_id: string | null
          capacity: number | null
          code: string | null
          created_at: string
          email: string | null
          id: string
          manager: string | null
          name: string
          phone: string | null
          status: string | null
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          branch_id?: string | null
          capacity?: number | null
          code?: string | null
          created_at?: string
          email?: string | null
          id?: string
          manager?: string | null
          name: string
          phone?: string | null
          status?: string | null
          type: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          branch_id?: string | null
          capacity?: number | null
          code?: string | null
          created_at?: string
          email?: string | null
          id?: string
          manager?: string | null
          name?: string
          phone?: string | null
          status?: string | null
          type?: string
          updated_at?: string
        }
        Relationships: []
      }
      suppliers: {
        Row: {
          address: string | null
          bank_details: Json | null
          code: string | null
          contact_person: string | null
          created_at: string
          credit_limit: number | null
          due_days: number | null
          email: string | null
          id: string
          is_active: boolean | null
          kra_pin: string | null
          name: string
          notes: string | null
          payment_period: number | null
          payment_terms: string | null
          phone: string | null
          phone_alt: string | null
          registration_no: string | null
          status: string | null
          updated_at: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          bank_details?: Json | null
          code?: string | null
          contact_person?: string | null
          created_at?: string
          credit_limit?: number | null
          due_days?: number | null
          email?: string | null
          id?: string
          is_active?: boolean | null
          kra_pin?: string | null
          name: string
          notes?: string | null
          payment_period?: number | null
          payment_terms?: string | null
          phone?: string | null
          phone_alt?: string | null
          registration_no?: string | null
          status?: string | null
          updated_at?: string
          website?: string | null
        }
        Update: {
          address?: string | null
          bank_details?: Json | null
          code?: string | null
          contact_person?: string | null
          created_at?: string
          credit_limit?: number | null
          due_days?: number | null
          email?: string | null
          id?: string
          is_active?: boolean | null
          kra_pin?: string | null
          name?: string
          notes?: string | null
          payment_period?: number | null
          payment_terms?: string | null
          phone?: string | null
          phone_alt?: string | null
          registration_no?: string | null
          status?: string | null
          updated_at?: string
          website?: string | null
        }
        Relationships: []
      }
      test_movements: {
        Row: {
          created_at: string | null
          id: string
          test_type: Database["public"]["Enums"]["test_movement_type"]
          transaction_no: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          test_type: Database["public"]["Enums"]["test_movement_type"]
          transaction_no: string
        }
        Update: {
          created_at?: string | null
          id?: string
          test_type?: Database["public"]["Enums"]["test_movement_type"]
          transaction_no?: string
        }
        Relationships: []
      }
      test_simple: {
        Row: {
          created_at: string
          id: string
          transaction_no: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          transaction_no: string
        }
        Update: {
          created_at?: string
          id?: string
          transaction_no?: string
        }
        Relationships: []
      }
      transfer_items: {
        Row: {
          batch_number: string | null
          id: string
          product_id: string | null
          quantity: number
          transfer_id: string
          unit_cost: number | null
        }
        ComputedFields: never
        Insert: {
          batch_number?: string | null
          id?: string
          product_id?: string | null
          quantity: number
          transfer_id: string
          unit_cost?: number | null
        }
        Update: {
          batch_number?: string | null
          id?: string
          product_id?: string | null
          quantity?: number
          transfer_id?: string
          unit_cost?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "transfer_items_transfer_id_fkey"
            columns: ["transfer_id"]
            isOneToOne: false
            referencedRelation: "transfers"
            referencedColumns: ["id"]
          },
        ]
      }
      transfers: {
        Row: {
          approved_by: string | null
          created_at: string
          dispatch_date: string | null
          driver: string | null
          from_store_id: string
          id: string
          notes: string | null
          receive_date: string | null
          requested_by: string | null
          status: string
          to_store_id: string
          transfer_no: string
          updated_at: string
          vehicle: string | null
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          created_at?: string
          dispatch_date?: string | null
          driver?: string | null
          from_store_id: string
          id?: string
          notes?: string | null
          receive_date?: string | null
          requested_by?: string | null
          status?: string
          to_store_id: string
          transfer_no: string
          updated_at?: string
          vehicle?: string | null
        }
        Update: {
          approved_by?: string | null
          created_at?: string
          dispatch_date?: string | null
          driver?: string | null
          from_store_id?: string
          id?: string
          notes?: string | null
          receive_date?: string | null
          requested_by?: string | null
          status?: string
          to_store_id?: string
          transfer_no?: string
          updated_at?: string
          vehicle?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "transfers_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transfers_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "transfers_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "transfers_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transfers_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transfers_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "transfers_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "transfers_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      trips: {
        Row: {
          created_at: string
          driver_id: string
          end_odometer: number | null
          ended_at: string | null
          id: string
          notes: string | null
          start_odometer: number | null
          started_at: string
          updated_at: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          driver_id: string
          end_odometer?: number | null
          ended_at?: string | null
          id?: string
          notes?: string | null
          start_odometer?: number | null
          started_at?: string
          updated_at?: string
          vehicle_id?: string | null
        }
        Update: {
          created_at?: string
          driver_id?: string
          end_odometer?: number | null
          ended_at?: string | null
          id?: string
          notes?: string | null
          start_odometer?: number | null
          started_at?: string
          updated_at?: string
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trips_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      vehicles: {
        Row: {
          assigned_driver: string | null
          capacity_kg: number | null
          created_at: string
          id: string
          is_active: boolean
          model: string | null
          notes: string | null
          plate_no: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_driver?: string | null
          capacity_kg?: number | null
          created_at?: string
          id?: string
          is_active?: boolean
          model?: string | null
          notes?: string | null
          plate_no: string
          updated_at?: string
        }
        Update: {
          assigned_driver?: string | null
          capacity_kg?: number | null
          created_at?: string
          id?: string
          is_active?: boolean
          model?: string | null
          notes?: string | null
          plate_no?: string
          updated_at?: string
        }
        Relationships: []
      }
      warehouse_aisles: {
        Row: {
          aisle_number: number
          created_at: string
          description: string | null
          id: string
          zone_id: string
        }
        ComputedFields: never
        Insert: {
          aisle_number: number
          created_at?: string
          description?: string | null
          id?: string
          zone_id: string
        }
        Update: {
          aisle_number?: number
          created_at?: string
          description?: string | null
          id?: string
          zone_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouse_aisles_zone_id_fkey"
            columns: ["zone_id"]
            isOneToOne: false
            referencedRelation: "warehouse_zones"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouse_bins: {
        Row: {
          bin_barcode: string | null
          bin_number: number
          created_at: string
          id: string
          location_code: string | null
          shelf_id: string
        }
        ComputedFields: never
        Insert: {
          bin_barcode?: string | null
          bin_number: number
          created_at?: string
          id?: string
          location_code?: string | null
          shelf_id: string
        }
        Update: {
          bin_barcode?: string | null
          bin_number?: number
          created_at?: string
          id?: string
          location_code?: string | null
          shelf_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouse_bins_shelf_id_fkey"
            columns: ["shelf_id"]
            isOneToOne: false
            referencedRelation: "warehouse_shelves"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouse_racks: {
        Row: {
          aisle_id: string
          created_at: string
          description: string | null
          id: string
          rack_number: number
        }
        ComputedFields: never
        Insert: {
          aisle_id: string
          created_at?: string
          description?: string | null
          id?: string
          rack_number: number
        }
        Update: {
          aisle_id?: string
          created_at?: string
          description?: string | null
          id?: string
          rack_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "warehouse_racks_aisle_id_fkey"
            columns: ["aisle_id"]
            isOneToOne: false
            referencedRelation: "warehouse_aisles"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouse_shelves: {
        Row: {
          created_at: string
          description: string | null
          id: string
          rack_id: string
          shelf_number: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          rack_id: string
          shelf_number: number
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          rack_id?: string
          shelf_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "warehouse_shelves_rack_id_fkey"
            columns: ["rack_id"]
            isOneToOne: false
            referencedRelation: "warehouse_racks"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouse_zones: {
        Row: {
          capacity_units: number | null
          created_at: string
          description: string | null
          id: string
          store_id: string
          updated_at: string
          zone_name: string
        }
        ComputedFields: never
        Insert: {
          capacity_units?: number | null
          created_at?: string
          description?: string | null
          id?: string
          store_id: string
          updated_at?: string
          zone_name: string
        }
        Update: {
          capacity_units?: number | null
          created_at?: string
          description?: string | null
          id?: string
          store_id?: string
          updated_at?: string
          zone_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouse_zones_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_inventory_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warehouse_zones_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["from_store_id"]
          },
          {
            foreignKeyName: "warehouse_zones_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "store_transfer_summary"
            referencedColumns: ["to_store_id"]
          },
          {
            foreignKeyName: "warehouse_zones_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      expense_category_summary: {
        Row: {
          amount_last_30d: number | null
          amount_last_year: number | null
          approved_count: number | null
          category_name: string | null
          expense_count: number | null
          id: string | null
          last_expense_date: string | null
          pending_count: number | null
          rejected_count: number | null
          total_amount: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      expense_trend_daily: {
        Row: {
          approved_count: number | null
          daily_total: number | null
          expense_count: number | null
          expense_date: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      expenses_pending_approval: {
        Row: {
          amount: number | null
          branch_name: string | null
          category: string | null
          created_at: string | null
          days_pending: string | null
          expense_date: string | null
          expense_no: string | null
          id: string | null
          submitted_by: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      expenses_recent: {
        Row: {
          amount: number | null
          approval_status: string | null
          branch_name: string | null
          category: string | null
          created_at: string | null
          description: string | null
          expense_date: string | null
          expense_no: string | null
          id: string | null
          paid_by: string | null
          payment_method: string | null
          receipt_ref: string | null
          supplier_name: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      store_inventory_summary: {
        Row: {
          capacity: number | null
          capacity_percent: number | null
          created_at: string | null
          id: string | null
          inventory_value: number | null
          last_stock_update: string | null
          product_count: number | null
          store_code: string | null
          store_name: string | null
          store_type: string | null
          total_quantity: number | null
        }
        ComputedFields: never
        Insert: {
          capacity?: number | null
          capacity_percent?: never
          created_at?: string | null
          id?: string | null
          inventory_value?: never
          last_stock_update?: never
          product_count?: never
          store_code?: string | null
          store_name?: string | null
          store_type?: string | null
          total_quantity?: never
        }
        Update: {
          capacity?: number | null
          capacity_percent?: never
          created_at?: string | null
          id?: string | null
          inventory_value?: never
          last_stock_update?: never
          product_count?: never
          store_code?: string | null
          store_name?: string | null
          store_type?: string | null
          total_quantity?: never
        }
        Relationships: []
      }
      store_recent_movements: {
        Row: {
          approval_status: string | null
          branch_id: string | null
          created_at: string | null
          from_store: string | null
          id: string | null
          movement_type: string | null
          product_id: string | null
          product_name: string | null
          quantity: number | null
          to_store: string | null
          transaction_no: string | null
          unit_cost: number | null
          user_email: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      store_transfer_summary: {
        Row: {
          approved_transfers: number | null
          draft_transfers: number | null
          from_store: string | null
          from_store_id: string | null
          in_transit_transfers: number | null
          received_transfers: number | null
          to_store: string | null
          to_store_id: string | null
          total_items: number | null
          total_transfers: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      supplier_payment_aging: {
        Row: {
          balance_due: number | null
          created_at: string | null
          days_overdue: number | null
          due_date: string | null
          id: string | null
          payment_status: string | null
          purchase_no: string | null
          recorded_status: string | null
          supplier_name: string | null
          total: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      supplier_performance_summary: {
        Row: {
          contact_person: string | null
          created_at: string | null
          credit_limit: number | null
          credit_utilization_percent: number | null
          email: string | null
          id: string | null
          phone: string | null
          purchases_last_30d: number | null
          spent_last_30d: number | null
          status: string | null
          supplier_code: string | null
          supplier_name: string | null
          total_outstanding: number | null
          total_purchases: number | null
          total_spent: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      supplier_recent_purchases: {
        Row: {
          amount_paid: number | null
          balance_due: number | null
          created_at: string | null
          due_date: string | null
          id: string | null
          invoice_no: string | null
          item_count: number | null
          payment_status: string | null
          purchase_no: string | null
          store_name: string | null
          supplier_code: string | null
          supplier_name: string | null
          total: number | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      apply_stock_movement: {
        Args: {
          _branch_id: string
          _movement_type: Database["public"]["Enums"]["stock_movement_type"]
          _notes?: string
          _product_id: string
          _quantity: number
          _reference?: string
          _unit_cost?: number
        }
        Returns: string
      }
      get_bin_location_code: { Args: { bin_id: string }; Returns: string }
      get_stk_request_status: {
        Args: { _checkout_request_id: string }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      log_stk_request: {
        Args: {
          _amount: number
          _branch_id: string
          _checkout_request_id: string
          _merchant_request_id: string
          _phone: string
          _reference: string
          _sale_id: string
        }
        Returns: Json
      }
      process_sale:
        | {
            Args: {
              _branch_id: string
              _cashier_id: string
              _customer_id: string
              _discount: number
              _items: Json
              _notes: string
              _payments: Json
              _sale_type: Database["public"]["Enums"]["sale_type"]
              _shift_id: string
              _tax: number
            }
            Returns: Json
          }
        | {
            Args: {
              _branch_id: string
              _customer_id: string
              _discount: number
              _items: Json
              _notes: string
              _payments: Json
              _sale_type: Database["public"]["Enums"]["sale_type"]
              _shift_id: string
              _tax: number
            }
            Returns: Json
          }
      process_sale_compat: {
        Args: {
          _branch_id: string
          _cashier_id?: string
          _customer_id?: string
          _discount?: number
          _items?: Json
          _notes?: string
          _payments?: Json
          _sale_type?: Database["public"]["Enums"]["sale_type"]
          _shift_id?: string
          _tax?: number
        }
        Returns: Json
      }
      process_stk_callback: {
        Args: {
          _amount: number
          _checkout_request_id: string
          _merchant_request_id: string
          _mpesa_receipt: string
          _phone_number: string
          _request_body: Json
          _result_code: string
          _result_desc: string
          _transaction_date: string
        }
        Returns: Json
      }
      query_stk_requests: {
        Args: { _limit?: number; _offset?: number; _status?: string }
        Returns: Json
      }
    }
    Enums: {
      app_role:
        | "super_admin"
        | "admin"
        | "manager"
        | "cashier"
        | "distributor"
        | "driver"
      approval_status: "pending" | "approved" | "rejected"
      delivery_status:
        | "pending"
        | "assigned"
        | "in_transit"
        | "delivered"
        | "failed"
        | "cancelled"
      movement_type:
        | "purchase"
        | "sale"
        | "return_to_supplier"
        | "customer_return"
        | "adjustment"
        | "damaged"
        | "expired"
        | "store_to_shop"
        | "store_to_branch"
        | "branch_to_branch"
        | "branch_to_store"
        | "shop_to_store"
        | "internal_consumption"
        | "sample"
        | "donation"
        | "inventory_count"
      payment_method:
        | "cash"
        | "cheque"
        | "mpesa"
        | "bank_transfer"
        | "credit"
        | "bank_deposit"
        | "card"
      payment_status: "paid" | "partial" | "credit" | "pending" | "overdue"
      product_unit:
        | "gram"
        | "kg"
        | "ml"
        | "litre"
        | "piece"
        | "packet"
        | "bottle"
        | "sachet"
      purchase_status:
        | "draft"
        | "ordered"
        | "partially_received"
        | "received"
        | "cancelled"
      sale_type: "cash" | "credit"
      shift_status: "open" | "closed"
      stock_movement_type:
        | "purchase"
        | "sale"
        | "adjustment"
        | "transfer_in"
        | "transfer_out"
        | "return"
        | "expiry"
        | "damage"
        | "opening"
      test_movement_type: "purchase" | "sale"
      transfer_status:
        | "draft"
        | "approved"
        | "dispatched"
        | "in_transit"
        | "received"
        | "cancelled"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: [
        "super_admin",
        "admin",
        "manager",
        "cashier",
        "distributor",
        "driver",
      ],
      approval_status: ["pending", "approved", "rejected"],
      delivery_status: [
        "pending",
        "assigned",
        "in_transit",
        "delivered",
        "failed",
        "cancelled",
      ],
      movement_type: [
        "purchase",
        "sale",
        "return_to_supplier",
        "customer_return",
        "adjustment",
        "damaged",
        "expired",
        "store_to_shop",
        "store_to_branch",
        "branch_to_branch",
        "branch_to_store",
        "shop_to_store",
        "internal_consumption",
        "sample",
        "donation",
        "inventory_count",
      ],
      payment_method: [
        "cash",
        "cheque",
        "mpesa",
        "bank_transfer",
        "credit",
        "bank_deposit",
        "card",
      ],
      payment_status: ["paid", "partial", "credit", "pending", "overdue"],
      product_unit: [
        "gram",
        "kg",
        "ml",
        "litre",
        "piece",
        "packet",
        "bottle",
        "sachet",
      ],
      purchase_status: [
        "draft",
        "ordered",
        "partially_received",
        "received",
        "cancelled",
      ],
      sale_type: ["cash", "credit"],
      shift_status: ["open", "closed"],
      stock_movement_type: [
        "purchase",
        "sale",
        "adjustment",
        "transfer_in",
        "transfer_out",
        "return",
        "expiry",
        "damage",
        "opening",
      ],
      test_movement_type: ["purchase", "sale"],
      transfer_status: [
        "draft",
        "approved",
        "dispatched",
        "in_transit",
        "received",
        "cancelled",
      ],
    },
  },
} as const
