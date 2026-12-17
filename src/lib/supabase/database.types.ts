import type { ProjectBranch, ProjectGovernorate } from '@/lib/intake/projectBranch';

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Enums: {
      app_role:
        | "Admin"
        | "Sales Director"
        | "CEO"
        | "Company Owner"
        | "Sales Manager"
        | "Indoor Sales"
        | "Outdoor Sales"
        | "Sales Rep"
        | "Finance / Accountant"
        | "Finance Manager"
        | "Accountant"
        | "CFO"
        | "Operations Manager"
        | "Procurement Engineer"
        | "Project Manager"
        | "Project Engineer"
        | "Site Engineer"
        | "Auditor"
        | "Audit Team"
        | "Branch Manager"
        | "Factory"
        | "Glass Department"
        | "Delivery Head"
        | "Delivery Team"
        | "Installation Head"
        | "Installation Team"
        | "Quality Control"
        | "HR";
      project_status:
        | "Draft"
        | "Measuring"
        | "Quotation"
        | "Contract"
        | "Production"
        | "Completed";
      quotation_status: "Draft" | "Sent" | "Approved" | "Rejected" | "Expired";
      contract_status: "Draft" | "Review" | "Active" | "Completed" | "Cancelled";
      project_workflow_status:
        | "sales_client_created"
        | "sales_opportunity_created"
        | "sales_quotation_created"
        | "sales_contract_created"
        | "finance_down_payment_pending"
        | "finance_down_payment_confirmed"
        | "finance_payment_exception"
        | "operations_manager_review"
        | "project_manager_assigned"
        | "project_engineer_assigned"
        | "site_engineer_assigned"
        | "measurement_pending"
        | "project_description_draft"
        | "audit_pending"
        | "audit_rejected"
        | "audit_approved"
        | "finance_final_check"
        | "branch_manager_review"
        | "approved_for_factory"
        | "sent_to_factory"
        | "factory_in_progress"
        | "factory_completed"
        | "glass_production"
        | "assembly"
        | "final_payment_requested"
        | "final_payment_received"
        | "delivery_pending"
        | "delivered"
        | "installation_in_progress"
        | "installation_completed"
        | "quality_control"
        | "project_handover"
        | "closed";
      document_owner_type: "client" | "project" | "quotation" | "contract";
      activity_entity_type:
        | "profile"
        | "client"
        | "project"
        | "opening"
        | "quotation"
        | "quotation_item"
        | "contract"
        | "document";
    };
    Tables: {
      finance_contract_values: {
        Row: { id: string; project_id: string; amount: number; previous_amount: number | null; currency: string; contract_number: string; recorded_by: string; recorded_at: string; note: string | null; source_workflow_revision: number; final_payment_reopened: boolean };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      operations_project_completions: {
        Row: { project_id: string; contract_number: string; completed_by: string; completed_at: string; source_workflow_revision: number };
        Insert: never;
        Update: never;
      };
      finance_final_payment_confirmations: {
        Row: { project_id: string; contract_number: string; confirmed_by: string; confirmed_at: string; source_workflow_revision: number; contract_total: number; total_paid: number; currency: string };
        Insert: never;
        Update: never;
      };
      finance_payment_exception_requests: {
        Row: {
          id: string; project_id: string; assigned_to: string; assigned_to_name: string; assigned_to_role: string;
          requested_by: string; requested_at: string; note: string | null; amount: number; currency: string;
          contract_number: string; contract_total: number; source_workflow_revision: number; contract_fingerprint: string;
          status: 'pending' | 'approved' | 'rejected'; decided_by: string | null; decided_at: string | null; decision_note: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      finance_exception_authorizers: {
        Row: { profile_id: string; authorizer_role: string; assigned_at: string; assignment_note: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      finance_first_payment_exceptions: {
        Row: { project_id: string; authorized_by: string; authorized_by_name: string; authorized_by_role: string; recorded_by: string; recorded_at: string; note: string | null; contract_number: string; source_workflow_revision: number };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      finance_first_payments: {
        Row: { project_id: string; amount: number; currency: string; confirmed_by: string; confirmed_at: string; contract_number: string; source_workflow_revision: number };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      contract_document_revisions: {
        Row: {
          id:string;project_id:string;document_revision:number;source_workflow_revision:number;
          source_contract:Json;contract:Json;format_version:'billable-opening-schedule-v1';
          revision_reason:'opening_schedule'|'client_name_correction'|'skylight_removal'|'scope_addition';superseded_at:string|null;
          status:'pending_approval'|'approved'|'signed';revision:number;source_signed_at:string|null;
          created_at:string;created_by:string;approved_at:string|null;approved_by:string|null;signed_at:string|null;evidence:Json|null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      offline_quotation_receipts: {
        Row: {operation_id:string;actor_id:string;project_id:string;action:'save'|'save-shared-prices';expected_revision:number;original_request:Json;recorded_at:string;synced_at:string;result:Json};
        Insert: never;
        Update: never;
        Relationships: [];
      };
      opening_size_history: {
        Row: {id:string;project_id:string;opening_id:string;source_opening_id:string;previous_width:number;previous_height:number;previous_quantity:number;width:number;height:number;quantity:number;reason:string;changed_by:string;changed_at:string;quotation_version:number};
        Insert: never;
        Update: never;
        Relationships: [];
      };
      measurement_completion_reports: {
        Row: {id:string;project_id:string;note:string;photo:string|null;has_photo:boolean;recorded_by:string|null;recorded_by_name:string;recorded_at:string};
        Insert: {id:string;project_id:string;note?:string;photo?:string|null;recorded_by?:string|null;recorded_by_name:string;recorded_at:string};
        Update: never;
        Relationships: [];
      };
      field_sync_receipts: {
        Row: {operation_id:string;actor_id:string;project_id:string;action:string;payload_hash:string;recorded_at:string;synced_at:string;result:Json};
        Insert: {operation_id:string;actor_id:string;project_id:string;action:string;payload_hash:string;recorded_at:string;synced_at?:string;result:Json};
        Update: {result?:Json};
        Relationships: [];
      };

      project_file_cleanup: {
        Row: {project_id:string;path:string};
        Insert: {project_id:string;path:string};
        Update: {project_id?:string;path?:string};
        Relationships: [];
      };

      quotation_revisions: {
        Row: {project_id:string;version:number;workflow_revision:number;quotation:Json;contract:Json|null;previous_stage:string;approved_by:string|null;approved_at:string|null;superseded_by:string|null;superseded_at:string};
        Insert: {project_id:string;version:number;workflow_revision:number;quotation:Json;contract?:Json|null;previous_stage:string;approved_by?:string|null;approved_at?:string|null;superseded_by?:string|null;superseded_at?:string};
        Update: never;
        Relationships: [];
      };
      sales_workflows: {
        Row: { project_id: string; revision: number; stage: string; quotation: Json; contract: Json | null; evidence: Json | null; approved_by: string | null; approved_at: string | null; signed_at: string | null; accepted_by: string | null; accepted_at: string | null; updated_at: string };
        Insert: { project_id: string; revision?: number; stage: string; quotation: Json; contract?: Json | null; evidence?: Json | null };
        Update: { stage?: string; revision?: number; quotation?: Json; contract?: Json | null; evidence?: Json | null };
        Relationships: [];
      };
      skylight_calculations: {
        Row: {reference_copy:number|null;id:string;project_id:string;opening_id:string;opening_snapshot:Json;status:'pending'|'draft'|'completed'|'cancelled';revision:number;request_cycle:number;source_workflow_revision:number;assigned_to:string|null;requested_by:string|null;requested_at:string;snapshot:Json|null;selling_price_iqd:number|null;engine_version:string|null;completed_by:string|null;completed_at:string|null;updated_at:string};
        Insert: never;
        Update: never;
        Relationships: [];
      };
      skylight_engineer_routing: {
        Row: {scope_key:string;engineer_id:string;updated_by:string;updated_at:string};
        Insert: never;
        Update: never;
        Relationships: [];
      };
      skylight_calculation_versions: {
        Row: {reference_copy:number|null;calculation_id:string;revision:number;request_cycle:number;status:string;snapshot:Json|null;selling_price_iqd:number|null;engine_version:string|null;recorded_by:string;recorded_at:string};
        Insert: never;
        Update: never;
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          email: string;
          username: string | null;
          full_name: string | null;
          branch: "Karkh" | "Rasafa" | "Najaf" | null;
          indoor_own_karkh_projects: boolean;
          outdoor_rotation_start_branch: "Karkh" | "Rasafa" | null;
          outdoor_team_key: "ahmad_mohammad" | "sajjad_ehab" | null;
          role: Database["public"]["Enums"]["app_role"];
          is_active: boolean;
          status: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          username?: string | null;
          full_name?: string | null;
          branch?: "Karkh" | "Rasafa" | "Najaf" | null;
          indoor_own_karkh_projects?: boolean;
          outdoor_rotation_start_branch?: "Karkh" | "Rasafa" | null;
          outdoor_team_key?: "ahmad_mohammad" | "sajjad_ehab" | null;
          role?: Database["public"]["Enums"]["app_role"];
          is_active?: boolean;
          status?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["profiles"]["Insert"]>;
      };
      clients: {
        Row: {
          id: string;
          client_name: string;
          mobile: string | null;
          alternate_mobile: string | null;
          address: string | null;
          province: string | null;
          city: string | null;
          email: string | null;
          notes: string | null;
          client_type: "individual" | "company";
          company_name: string | null;
          whatsapp: string | null;
          preferred_language: "ar" | "en";
          normalized_mobile: string;
          normalized_whatsapp: string;
          archived_at: string | null;
          archived_by: string | null;
          archive_reason: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_name: string;
          mobile?: string | null;
          alternate_mobile?: string | null;
          address?: string | null;
          province?: string | null;
          city?: string | null;
          email?: string | null;
          notes?: string | null;
          client_type?: "individual" | "company";
          company_name?: string | null;
          whatsapp?: string | null;
          preferred_language?: "ar" | "en";
          archived_at?: string | null;
          archived_by?: string | null;
          archive_reason?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["clients"]["Insert"]>;
      };
      client_contacts: {
        Row: {
          id: string;
          client_id: string;
          project_id: string | null;
          contact_type:
            | "client"
            | "company"
            | "engineer"
            | "consultant"
            | "contractor"
            | "procurement"
            | "finance"
            | "other";
          contact_name: string;
          role_title: string | null;
          mobile: string | null;
          whatsapp: string | null;
          email: string | null;
          is_primary: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          project_id?: string | null;
          contact_type?: Database["public"]["Tables"]["client_contacts"]["Row"]["contact_type"];
          contact_name: string;
          role_title?: string | null;
          mobile?: string | null;
          whatsapp?: string | null;
          email?: string | null;
          is_primary?: boolean;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["client_contacts"]["Insert"]
        >;
      };
      projects: {
        Row: {
          project_date: string | null;
          additional_openings_state: "requested" | "submitted" | null;
          additional_openings_original_ids: string[];
          building_type: "commercial_building" | "residential_building" | "villa_house" | null;
          id: string;
          project_number: string;
          reference_scheme: "shared-v1" | null;
          project_name: string;
          client_id: string;
          address: string | null;
          location_latitude: number | null;
          location_longitude: number | null;
          geofence_radius_meters: number | null;
          project_type: string | null;
          branch: ProjectBranch | null;
          measurement_branch: "Karkh" | "Rasafa" | null;
          measurement_exception_employee_id: string | null;
          measurement_exception_assignment_id: string | null;
          measurement_exception_reason: string | null;
          governorate: ProjectGovernorate | null;
          governorate_office: "Karkh" | null;
          sales_engineer_id: string | null;
          measurement_assignment_id: string | null;
          assigned_outdoor_sales_id: string | null;
          legacy_outdoor_sales_id: string | null;
          status: Database["public"]["Enums"]["project_status"];
          workflow_status: Database["public"]["Enums"]["project_workflow_status"];
          operations_manager_id: string | null;
          project_manager_id: string | null;
          project_engineer_id: string | null;
          site_engineer_id: string | null;
          original_source:
            | "outdoor_sales"
            | "showroom_walk_in"
            | "existing_client"
            | "referral"
            | "phone_inquiry"
            | "website"
            | "social_media"
            | "management_referral"
            | "other"
            | "legacy";
          original_creator_id: string | null;
          original_creator_role: Database["public"]["Enums"]["app_role"] | null;
          owner_id: string | null;
          responsible_user_id: string | null;
          responsible_department:
            | "indoor_sales"
            | "outdoor_sales"
            | "sales_management"
            | "operations"
            | "finance"
            | "sales"
            | "unassigned";
          sales_status: string;
          structure_readiness:
            | "unknown"
            | "ready"
            | "partially_ready"
            | "not_ready";
          expected_structure_ready_date: string | null;
          next_follow_up_at: string | null;
          follow_up_type: string | null;
          follow_up_detail: string | null;
          follow_up_owner_id: string | null;
          priority: "low" | "normal" | "high" | "urgent";
          estimated_value: number | null;
          project_notes: string | null;
          readiness_note: string | null;
          client_cancellation_note: string | null;
          client_cancelled_at: string | null;
          client_cancelled_by: string | null;
          measurement_delayed: boolean;
          measurement_delay_reason: "client_delay" | "client_no_answer" | "site_closed" | null;
          measurement_delay_note: string | null;
          measurement_delayed_at: string | null;
          measurement_delayed_by: string | null;
          last_updated_by: string | null;
          archived_at: string | null;
          archived_by: string | null;
          archive_reason: string | null;
          engineer_name: string | null;
          consultant_name: string | null;
          contractor_name: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          additional_openings_state?: "requested" | "submitted" | null;
          project_date?: string | null;
          additional_openings_original_ids?: string[];
          building_type?: "commercial_building" | "residential_building" | "villa_house" | null;
          id?: string;
          project_number: string;
          reference_scheme?: "shared-v1" | null;
          project_name: string;
          client_id: string;
          address?: string | null;
          location_latitude?: number | null;
          location_longitude?: number | null;
          geofence_radius_meters?: number | null;
          project_type?: string | null;
          branch?: ProjectBranch | null;
          measurement_branch?: "Karkh" | "Rasafa" | null;
          measurement_exception_employee_id?: string | null;
          measurement_exception_assignment_id?: string | null;
          measurement_exception_reason?: string | null;
          governorate?: ProjectGovernorate | null;
          governorate_office?: "Karkh" | null;
          sales_engineer_id?: string | null;
          measurement_assignment_id?: string | null;
          assigned_outdoor_sales_id?: string | null;
          legacy_outdoor_sales_id?: string | null;
          status?: Database["public"]["Enums"]["project_status"];
          workflow_status?: Database["public"]["Enums"]["project_workflow_status"];
          operations_manager_id?: string | null;
          project_manager_id?: string | null;
          project_engineer_id?: string | null;
          site_engineer_id?: string | null;
          original_source?: Database["public"]["Tables"]["projects"]["Row"]["original_source"];
          original_creator_id?: string | null;
          original_creator_role?: Database["public"]["Enums"]["app_role"] | null;
          owner_id?: string | null;
          responsible_user_id?: string | null;
          responsible_department?: Database["public"]["Tables"]["projects"]["Row"]["responsible_department"];
          sales_status?: string;
          structure_readiness?:
            | "unknown"
            | "ready"
            | "partially_ready"
            | "not_ready";
          expected_structure_ready_date?: string | null;
          next_follow_up_at?: string | null;
          follow_up_type?: string | null;
          follow_up_detail?: string | null;
          follow_up_owner_id?: string | null;
          priority?: "low" | "normal" | "high" | "urgent";
          estimated_value?: number | null;
          project_notes?: string | null;
          readiness_note?: string | null;
          client_cancellation_note?: string | null;
          client_cancelled_at?: string | null;
          client_cancelled_by?: string | null;
          measurement_delayed?: boolean;
          measurement_delay_reason?: "client_delay" | "client_no_answer" | "site_closed" | null;
          measurement_delay_note?: string | null;
          measurement_delayed_at?: string | null;
          measurement_delayed_by?: string | null;
          last_updated_by?: string | null;
          archived_at?: string | null;
          archived_by?: string | null;
          archive_reason?: string | null;
          engineer_name?: string | null;
          consultant_name?: string | null;
          contractor_name?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["projects"]["Insert"]>;
      };
      openings: {
        Row: {
          has_arch: boolean;
          has_roller_shutter: boolean;
          work_area: "facade" | "internal" | null;
          facade_number: number | null;
          curtain_wall_capture: Json | null;
          has_curtain_wall_capture: boolean;
          skylight_capture: Json | null;
          has_skylight_capture: boolean;
          id: string;
          project_id: string;
          floor: string | null;
          room: string | null;
          opening_code: string;
          site_readiness: "ready" | "not_ready";
          width: number;
          height: number;
          solid_panel_height: number;
          fixed_height: number;
          quantity: number;
          area_sqm: number;
          product_system: string | null;
          glass_type: string | null;
          aluminum_color: string | null;
          shape: string | null;
          opening_type: string | null;
          bottom_frame: string | null;
          opening_direction: string | null;
          glass_color: string | null;
          measurement_request_id: string | null;
          measurement_visit_id: string | null;
          measurement_submission_id: string | null;
          measurement_version: number | null;
          notes: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          has_arch?: boolean;
          has_roller_shutter?: boolean;
          work_area?: "facade" | "internal" | null;
          facade_number?: number | null;
          curtain_wall_capture?: Json | null;
          skylight_capture?: Json | null;
          id?: string;
          project_id: string;
          floor?: string | null;
          room?: string | null;
          opening_code: string;
          site_readiness?: "ready" | "not_ready";
          width: number;
          height: number;
          solid_panel_height?: number;
          fixed_height?: number;
          quantity?: number;
          product_system?: string | null;
          glass_type?: string | null;
          aluminum_color?: string | null;
          shape?: string | null;
          opening_type?: string | null;
          bottom_frame?: string | null;
          opening_direction?: string | null;
          glass_color?: string | null;
          measurement_request_id?: string | null;
          measurement_visit_id?: string | null;
          measurement_submission_id?: string | null;
          measurement_version?: number | null;
          notes?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["openings"]["Insert"]>;
      };
      project_price_settings: {
        Row: {
          id: string;
          project_id: string;
          opening_id: string;
          unit_price: number;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          opening_id: string;
          unit_price?: number;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["project_price_settings"]["Insert"]>;
      };
      product_price_settings: {
        Row: {
          id: string;
          product_name: string;
          category: string | null;
          unit: string;
          unit_price: number;
          is_active: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          product_name: string;
          category?: string | null;
          unit?: string;
          unit_price?: number;
          is_active?: boolean;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["product_price_settings"]["Insert"]>;
      };
      project_costings: {
        Row: {
          id: string;
          project_id: string;
          aluminum_system_name: string | null;
          aluminum_system_cost: number;
          installation_cost: number;
          fabrication_cost: number;
          glass_cost: number;
          shipping_cost: number;
          total_profit: number;
          total_project_cost: number;
          supplier_quotation_path: string | null;
          supplier_quotation_name: string | null;
          notes: string | null;
          handoff_status: "draft" | "sent_to_sales";
          sent_to_sales_at: string | null;
          sent_to_sales_by: string | null;
          created_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          aluminum_system_name?: string | null;
          aluminum_system_cost?: number;
          installation_cost?: number;
          fabrication_cost?: number;
          glass_cost?: number;
          shipping_cost?: number;
          total_profit?: number;
          total_project_cost?: number;
          supplier_quotation_path?: string | null;
          supplier_quotation_name?: string | null;
          notes?: string | null;
          handoff_status?: "draft" | "sent_to_sales";
          sent_to_sales_at?: string | null;
          sent_to_sales_by?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["project_costings"]["Insert"]>;
      };
      employee_page_access: {
        Row: {
          id: string;
          user_id: string;
          route_path: string;
          can_access: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          route_path: string;
          can_access?: boolean;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["employee_page_access"]["Insert"]>;
      };
      quotations: {
        Row: {
          id: string;
          quotation_number: string;
          project_id: string;
          client_id: string;
          status: Database["public"]["Enums"]["quotation_status"];
          quotation_discount_percent: number;
          subtotal: number;
          line_discount_total: number;
          quotation_discount_total: number;
          grand_total: number;
          pricing_source: "catalog" | "project_costing";
          notes: string | null;
          prepared_by: string | null;
          prepared_by_text: string | null;
          client_representative: string | null;
          valid_until: string | null;
          created_by: string | null;
          current_version_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          quotation_number: string;
          project_id: string;
          client_id: string;
          status?: Database["public"]["Enums"]["quotation_status"];
          quotation_discount_percent?: number;
          subtotal?: number;
          line_discount_total?: number;
          quotation_discount_total?: number;
          grand_total?: number;
          pricing_source?: "catalog" | "project_costing";
          notes?: string | null;
          prepared_by?: string | null;
          prepared_by_text?: string | null;
          client_representative?: string | null;
          valid_until?: string | null;
          created_by?: string | null;
          current_version_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["quotations"]["Insert"]>;
      };
      quotation_items: {
        Row: {
          id: string;
          quotation_id: string;
          opening_id: string | null;
          opening_code: string;
          floor: string | null;
          room: string | null;
          width: number;
          height: number;
          solid_panel_height: number;
          quantity: number;
          area_sqm: number;
          product_system: string | null;
          glass_type: string | null;
          aluminum_color: string | null;
          unit_price: number;
          discount_percent: number;
          line_type: string;
          is_discountable: boolean;
          gross_total: number;
          discount_total: number;
          net_total: number;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          quotation_id: string;
          opening_id?: string | null;
          opening_code: string;
          floor?: string | null;
          room?: string | null;
          width: number;
          height: number;
          solid_panel_height?: number;
          quantity?: number;
          product_system?: string | null;
          glass_type?: string | null;
          aluminum_color?: string | null;
          unit_price?: number;
          discount_percent?: number;
          line_type?: string;
          is_discountable?: boolean;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["quotation_items"]["Insert"]>;
      };
      quotation_versions: {
        Row: {
          id: string;
          quotation_id: string;
          version_number: number;
          status:
            | "draft"
            | "ready_for_review"
            | "approved"
            | "presented"
            | "sent"
            | "rejected"
            | "superseded"
            | "expired";
          quotation_discount_percent: number;
          subtotal: number;
          line_discount_total: number;
          quotation_discount_total: number;
          grand_total: number;
          pricing_source: "catalog" | "project_costing";
          notes: string | null;
          prepared_by_text: string | null;
          client_representative: string | null;
          created_by: string | null;
          approved_by: string | null;
          approved_at: string | null;
          presented_by: string | null;
          presented_at: string | null;
          sent_by: string | null;
          sent_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          quotation_id: string;
          version_number: number;
          status?: Database["public"]["Tables"]["quotation_versions"]["Row"]["status"];
          quotation_discount_percent?: number;
          subtotal?: number;
          line_discount_total?: number;
          quotation_discount_total?: number;
          grand_total?: number;
          pricing_source?: "catalog" | "project_costing";
          notes?: string | null;
          prepared_by_text?: string | null;
          client_representative?: string | null;
          created_by?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          presented_by?: string | null;
          presented_at?: string | null;
          sent_by?: string | null;
          sent_at?: string | null;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["quotation_versions"]["Insert"]
        >;
      };
      quotation_version_items: {
        Row: {
          id: string;
          quotation_version_id: string;
          source_quotation_item_id: string | null;
          opening_id: string | null;
          opening_code: string;
          floor: string | null;
          room: string | null;
          width: number;
          height: number;
          solid_panel_height: number;
          quantity: number;
          product_system: string | null;
          glass_type: string | null;
          aluminum_color: string | null;
          unit_price: number;
          discount_percent: number;
          line_type: string;
          is_discountable: boolean;
          notes: string | null;
          area_sqm: number;
          gross_total: number;
          discount_total: number;
          net_total: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          quotation_version_id: string;
          source_quotation_item_id?: string | null;
          opening_id?: string | null;
          opening_code: string;
          floor?: string | null;
          room?: string | null;
          width: number;
          height: number;
          solid_panel_height?: number;
          quantity?: number;
          product_system?: string | null;
          glass_type?: string | null;
          aluminum_color?: string | null;
          unit_price?: number;
          discount_percent?: number;
          line_type?: string;
          is_discountable?: boolean;
          notes?: string | null;
          area_sqm?: number;
          gross_total?: number;
          discount_total?: number;
          net_total?: number;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["quotation_version_items"]["Insert"]
        >;
      };
      contracts: {
        Row: {
          id: string;
          contract_number: string;
          project_id: string;
          quotation_id: string | null;
          quotation_version_id: string | null;
          client_id: string;
          status: Database["public"]["Enums"]["contract_status"];
          contract_value: number;
          pricing_source: "catalog" | "project_costing";
          source_contract_value: number;
          contract_discount_percent: number;
          contract_discount_total: number;
          signed_at: string | null;
          start_date: string | null;
          end_date: string | null;
          contract_date: string | null;
          payment_terms: string | null;
          warranty_terms: string | null;
          execution_terms: string | null;
          contract_terms: string | null;
          first_party_obligations: string | null;
          second_party_obligations: string | null;
          prepared_by_text: string | null;
          client_signature_data_url: string | null;
          client_signed_name: string | null;
          client_signed_at: string | null;
          sales_signature_data_url: string | null;
          sales_signed_name: string | null;
          sales_signed_at: string | null;
          signed_by_sales_user_id: string | null;
          language: string | null;
          notes: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          contract_number: string;
          project_id: string;
          quotation_id?: string | null;
          quotation_version_id?: string | null;
          client_id: string;
          status?: Database["public"]["Enums"]["contract_status"];
          contract_value?: number;
          pricing_source?: "catalog" | "project_costing";
          source_contract_value?: number;
          contract_discount_percent?: number;
          contract_discount_total?: number;
          signed_at?: string | null;
          start_date?: string | null;
          end_date?: string | null;
          contract_date?: string | null;
          payment_terms?: string | null;
          warranty_terms?: string | null;
          execution_terms?: string | null;
          contract_terms?: string | null;
          first_party_obligations?: string | null;
          second_party_obligations?: string | null;
          prepared_by_text?: string | null;
          client_signature_data_url?: string | null;
          client_signed_name?: string | null;
          client_signed_at?: string | null;
          sales_signature_data_url?: string | null;
          sales_signed_name?: string | null;
          sales_signed_at?: string | null;
          signed_by_sales_user_id?: string | null;
          language?: string | null;
          notes?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["contracts"]["Insert"]>;
      };
      operations_handoffs: {
        Row: {
          id: string;
          project_id: string;
          contract_id: string;
          quotation_version_id: string;
          status: "ready" | "accepted" | "returned";
          package_snapshot: Json;
          created_by: string | null;
          accepted_by: string | null;
          accepted_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          contract_id: string;
          quotation_version_id: string;
          status?: "ready" | "accepted" | "returned";
          package_snapshot?: Json;
          created_by?: string | null;
          accepted_by?: string | null;
          accepted_at?: string | null;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["operations_handoffs"]["Insert"]
        >;
      };
      documents: {
        Row: {
          id: string;
          owner_type: Database["public"]["Enums"]["document_owner_type"];
          client_id: string | null;
          project_id: string | null;
          quotation_id: string | null;
          contract_id: string | null;
          file_name: string;
          file_type: string | null;
          storage_bucket: string;
          storage_path: string;
          file_size_bytes: number | null;
          upload_status: 'uploading' | 'ready' | 'failed';
          uploaded_by: string | null;
          print_logo_url: string | null;
          print_header_text: string | null;
          print_footer_text: string | null;
          attachment_category:
            | "general"
            | "site_photo"
            | "drawing"
            | "client_document"
            | "scope"
            | "correspondence";
          archived_at: string | null;
          archived_by: string | null;
          archive_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_type: Database["public"]["Enums"]["document_owner_type"];
          client_id?: string | null;
          project_id?: string | null;
          quotation_id?: string | null;
          contract_id?: string | null;
          file_name: string;
          file_type?: string | null;
          storage_bucket: string;
          storage_path: string;
          file_size_bytes?: number | null;
          upload_status?: 'uploading' | 'ready' | 'failed';
          uploaded_by?: string | null;
          print_logo_url?: string | null;
          print_header_text?: string | null;
          print_footer_text?: string | null;
          attachment_category?:
            | "general"
            | "site_photo"
            | "drawing"
            | "client_document"
            | "scope"
            | "correspondence";
          archived_at?: string | null;
          archived_by?: string | null;
          archive_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["documents"]["Insert"]>;
      };
      activity_logs: {
        Row: {
          id: string;
          actor_id: string | null;
          entity_type: Database["public"]["Enums"]["activity_entity_type"];
          entity_id: string | null;
          action: string;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_id?: string | null;
          entity_type: Database["public"]["Enums"]["activity_entity_type"];
          entity_id?: string | null;
          action: string;
          metadata?: Json;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["activity_logs"]["Insert"]>;
      };
      sales_status_definitions: {
        Row: {
          status_key: string;
          sort_order: number;
          label_key: string;
          is_terminal: boolean;
          created_at: string;
        };
        Insert: {
          status_key: string;
          sort_order: number;
          label_key: string;
          is_terminal?: boolean;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["sales_status_definitions"]["Insert"]
        >;
      };
      sales_status_transitions: {
        Row: {
          from_status: string;
          to_status: string;
          allowed_roles: Database["public"]["Enums"]["app_role"][];
          requires_reason: boolean;
          created_at: string;
        };
        Insert: {
          from_status: string;
          to_status: string;
          allowed_roles: Database["public"]["Enums"]["app_role"][];
          requires_reason?: boolean;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["sales_status_transitions"]["Insert"]
        >;
      };
      project_assignments: {
        Row: {
          id: string;
          project_id: string;
          assignment_type:
            | "current_responsible"
            | "measurement"
            | "follow_up_support"
            | "temporary_support";
          assignee_id: string | null;
          assigned_by: string | null;
          assigned_at: string;
          ended_at: string | null;
          ended_by: string | null;
          reason: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          assignment_type: Database["public"]["Tables"]["project_assignments"]["Row"]["assignment_type"];
          assignee_id?: string | null;
          assigned_by?: string | null;
          assigned_at?: string;
          ended_at?: string | null;
          ended_by?: string | null;
          reason?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["project_assignments"]["Insert"]
        >;
      };
      project_ownership_history: {
        Row: {
          id: string;
          project_id: string;
          previous_owner_id: string | null;
          new_owner_id: string | null;
          changed_by: string | null;
          changed_by_role: Database["public"]["Enums"]["app_role"] | null;
          reason: string;
          correlation_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          previous_owner_id?: string | null;
          new_owner_id?: string | null;
          changed_by?: string | null;
          changed_by_role?: Database["public"]["Enums"]["app_role"] | null;
          reason: string;
          correlation_id?: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["project_ownership_history"]["Insert"]
        >;
      };
      appointments: {
        Row: {
          id: string;
          client_id: string;
          project_id: string;
          appointment_type:
            | "site_measurement"
            | "showroom_visit"
            | "quotation_presentation"
            | "contract_signing"
            | "client_meeting"
            | "follow_up_call";
          assigned_employee_id: string | null;
          created_by: string | null;
          starts_at: string;
          expected_duration_minutes: number | null;
          location: string | null;
          notes: string | null;
          status:
            | "proposed"
            | "confirmed"
            | "assigned"
            | "completed"
            | "postponed"
            | "cancelled"
            | "client_unavailable"
            | "no_show";
          completion_result: string | null;
          completed_at: string | null;
          cancelled_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          project_id: string;
          appointment_type: Database["public"]["Tables"]["appointments"]["Row"]["appointment_type"];
          assigned_employee_id?: string | null;
          created_by?: string | null;
          starts_at: string;
          expected_duration_minutes?: number | null;
          location?: string | null;
          notes?: string | null;
          status?: Database["public"]["Tables"]["appointments"]["Row"]["status"];
          completion_result?: string | null;
          completed_at?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["appointments"]["Insert"]
        >;
      };
      measurement_requests: {
        Row: {
          id: string;
          project_id: string;
          requested_by: string | null;
          return_to_user_id: string | null;
          assigned_to: string | null;
          appointment_id: string | null;
          status: string;
          instructions: string | null;
          preferred_at: string | null;
          requested_at: string;
          assigned_at: string | null;
          completed_at: string | null;
          cancelled_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          requested_by?: string | null;
          return_to_user_id?: string | null;
          assigned_to?: string | null;
          appointment_id?: string | null;
          status?: string;
          instructions?: string | null;
          preferred_at?: string | null;
          requested_at?: string;
          assigned_at?: string | null;
          completed_at?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["measurement_requests"]["Insert"]
        >;
      };
      measurement_visits: {
        Row: {
          id: string;
          measurement_request_id: string;
          appointment_id: string | null;
          performed_by: string | null;
          visit_number: number;
          started_at: string;
          draft_saved_at: string | null;
          completed_at: string | null;
          outcome: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          measurement_request_id: string;
          appointment_id?: string | null;
          performed_by?: string | null;
          visit_number?: number;
          started_at?: string;
          draft_saved_at?: string | null;
          completed_at?: string | null;
          outcome?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["measurement_visits"]["Insert"]
        >;
      };
      measurement_submissions: {
        Row: {
          id: string;
          measurement_request_id: string;
          measurement_visit_id: string;
          version: number;
          status: string;
          submitted_by: string | null;
          submitted_at: string;
          reviewed_by: string | null;
          reviewed_at: string | null;
          review_note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          measurement_request_id: string;
          measurement_visit_id: string;
          version: number;
          status?: string;
          submitted_by?: string | null;
          submitted_at?: string;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          review_note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["measurement_submissions"]["Insert"]
        >;
      };
      follow_up_tasks: {
        Row: {
          id: string;
          client_id: string;
          project_id: string;
          quotation_id: string | null;
          task_type: "structure_readiness" | "quotation";
          status: "open" | "completed" | "cancelled";
          owner_id: string | null;
          assigned_to: string | null;
          due_at: string;
          completed_at: string | null;
          completed_by: string | null;
          completion_outcome: string | null;
          rescheduled_from_id: string | null;
          deduplication_key: string | null;
          interval_source:
            | "manual"
            | "structure_readiness"
            | "quotation_default"
            | "rescheduled";
          reminder_at: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          project_id: string;
          quotation_id?: string | null;
          task_type: "structure_readiness" | "quotation";
          status?: "open" | "completed" | "cancelled";
          owner_id?: string | null;
          assigned_to?: string | null;
          due_at: string;
          completed_at?: string | null;
          completed_by?: string | null;
          completion_outcome?: string | null;
          rescheduled_from_id?: string | null;
          deduplication_key?: string | null;
          interval_source?:
            | "manual"
            | "structure_readiness"
            | "quotation_default"
            | "rescheduled";
          reminder_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["follow_up_tasks"]["Insert"]
        >;
      };
      follow_up_activities: {
        Row: {
          id: string;
          follow_up_task_id: string | null;
          client_id: string;
          project_id: string;
          employee_id: string | null;
          employee_role: Database["public"]["Enums"]["app_role"] | null;
          performed_at: string;
          method:
            | "phone_call"
            | "whatsapp"
            | "showroom_meeting"
            | "site_meeting"
            | "email"
            | "quotation_sent"
            | "quotation_printed"
            | "client_visit"
            | "internal_note"
            | "other"
            | "correction";
          client_response: string | null;
          internal_notes: string | null;
          outcome: string | null;
          previous_status: string | null;
          new_status: string | null;
          next_follow_up_at: string | null;
          appointment_id: string | null;
          client_answered: boolean | null;
          task_completed: boolean;
          correction_of_id: string | null;
          attachment_metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          follow_up_task_id?: string | null;
          client_id: string;
          project_id: string;
          employee_id?: string | null;
          employee_role?: Database["public"]["Enums"]["app_role"] | null;
          performed_at?: string;
          method: Database["public"]["Tables"]["follow_up_activities"]["Row"]["method"];
          client_response?: string | null;
          internal_notes?: string | null;
          outcome?: string | null;
          previous_status?: string | null;
          new_status?: string | null;
          next_follow_up_at?: string | null;
          appointment_id?: string | null;
          client_answered?: boolean | null;
          task_completed?: boolean;
          correction_of_id?: string | null;
          attachment_metadata?: Json;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["follow_up_activities"]["Insert"]
        >;
      };
      notifications: {
        Row: {
          id: string;
          recipient_id: string;
          notification_kind: "information" | "action_required" | "overdue";
          event_type: string;
          entity_type: string;
          entity_id: string | null;
          title_key: string;
          message_key: string;
          link_path: string | null;
          payload: Json;
          deduplication_key: string | null;
          read_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_id: string;
          notification_kind?: "information" | "action_required" | "overdue";
          event_type: string;
          entity_type: string;
          entity_id?: string | null;
          title_key: string;
          message_key: string;
          link_path?: string | null;
          payload?: Json;
          deduplication_key?: string | null;
          read_at?: string | null;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["notifications"]["Insert"]
        >;
      };
      audit_events: {
        Row: {
          id: string;
          actor_id: string | null;
          actor_role: Database["public"]["Enums"]["app_role"] | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          previous_value: Json | null;
          new_value: Json | null;
          reason: string | null;
          correlation_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_id?: string | null;
          actor_role?: Database["public"]["Enums"]["app_role"] | null;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          previous_value?: Json | null;
          new_value?: Json | null;
          reason?: string | null;
          correlation_id?: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["audit_events"]["Insert"]
        >;
      };
      project_status_history: {
        Row: {
          id: string;
          project_id: string;
          previous_status: string | null;
          new_status: string;
          changed_by: string | null;
          changed_by_role: Database["public"]["Enums"]["app_role"] | null;
          reason: string | null;
          correlation_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          previous_status?: string | null;
          new_status: string;
          changed_by?: string | null;
          changed_by_role?: Database["public"]["Enums"]["app_role"] | null;
          reason?: string | null;
          correlation_id?: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["project_status_history"]["Insert"]
        >;
      };
      workflow_settings: {
        Row: {
          setting_key: string;
          setting_value: Json;
          description: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          setting_key: string;
          setting_value: Json;
          description?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["workflow_settings"]["Insert"]
        >;
      };
      contract_templates: {
        Row: {
          id: string;
          payment_terms: string;
          warranty_terms: string;
          execution_terms: string;
          contract_terms: string;
          first_party_obligations: string;
          second_party_obligations: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          payment_terms?: string;
          warranty_terms?: string;
          execution_terms?: string;
          contract_terms?: string;
          first_party_obligations?: string;
          second_party_obligations?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["contract_templates"]["Insert"]>;
      };
    };
    Functions: {
      finance_contract_values_ready: { Args: Record<string, never>; Returns: boolean };
      record_finance_contract_value: {
        Args: { p_project: string; p_revision: number; p_value: string; p_amount: number | string; p_actor: string; p_note: string | null };
        Returns: Json;
      };
      operations_final_payment_ready: { Args: Record<string, never>; Returns: boolean };
      complete_operations_project: { Args: { p_project: string; p_revision: number; p_actor: string }; Returns: Json };
      confirm_finance_final_payment: { Args: { p_project: string; p_revision: number; p_actor: string }; Returns: Json };
      list_project_pdfs: { Args: { p_project: string; p_actor: string }; Returns: Json };
      reserve_project_pdf: { Args: { p_project: string; p_document: string; p_actor: string; p_name: string; p_bytes: number }; Returns: Json };
      get_project_pdf: { Args: { p_project: string; p_document: string; p_actor: string; p_write: boolean }; Returns: Json };
      finalize_project_pdf: { Args: { p_project: string; p_document: string; p_actor: string; p_bytes: number }; Returns: Json };
      fail_project_pdf: { Args: { p_project: string; p_document: string; p_actor: string }; Returns: undefined };
      finance_exception_approvals_ready: { Args: Record<string, never>; Returns: boolean };
      finance_direct_exceptions_ready: { Args: Record<string, never>; Returns: boolean };
      record_finance_payment_exception: {
        Args: { p_project: string; p_revision: number; p_authorized_by: string; p_actor: string; p_note: string | null; p_amount: number | string | null };
        Returns: Json;
      };
      request_finance_payment_exception: {
        Args: { p_project: string; p_revision: number; p_authorized_by: string; p_actor: string; p_note: string | null; p_amount: number | string | null };
        Returns: Json;
      };
      decide_finance_payment_exception: {
        Args: { p_request: string; p_actor: string; p_decision: 'approve' | 'reject'; p_note: string | null };
        Returns: Json;
      };
      branch_manager_branch_access_ready: { Args: Record<string, never>; Returns: boolean };
      finance_exception_payments_ready: { Args: Record<string, never>; Returns: boolean };
      release_finance_payment_exception_with_amount: {
        Args: { p_project: string; p_revision: number; p_authorized_by: string; p_actor: string; p_note: string | null; p_amount: number | string | null };
        Returns: Json;
      };
      finance_exception_authorizers_ready: { Args: Record<string, never>; Returns: boolean };
      finance_exception_authorizer_role: { Args: { p_profile: string }; Returns: string | null };
      finance_payment_exceptions_ready: { Args: Record<string, never>; Returns: boolean };
      release_finance_payment_exception: {
        Args: { p_project: string; p_revision: number; p_authorized_by: string; p_actor: string; p_note: string | null };
        Returns: Json;
      };
      accountant_branch_access_ready: { Args: Record<string, never>; Returns: boolean };
      finance_workflow_ready: { Args: Record<string, never>; Returns: boolean };
      confirm_finance_first_payment: {
        Args: { p_project: string; p_revision: number; p_amount: number | string; p_actor: string };
        Returns: Json;
      };
      create_contract_document_revision: { Args: {p_project:string;p_source_revision:number;p_actor:string}; Returns: Database['public']['Tables']['contract_document_revisions']['Row'] };
      create_skylight_removal_revision: { Args: {p_project:string;p_source_revision:number;p_source_document:string|null;p_removed_ids:string[];p_contract:Json;p_actor:string}; Returns: Database['public']['Tables']['contract_document_revisions']['Row'] };
      create_contract_scope_addition: { Args: {p_project:string;p_source_revision:number;p_source_document:string|null;p_contract:Json;p_actor:string}; Returns: Database['public']['Tables']['contract_document_revisions']['Row'] };
      discard_contract_scope_addition: { Args: {p_id:string;p_revision:number;p_actor:string}; Returns: Database['public']['Tables']['contract_document_revisions']['Row'] };
      discard_skylight_removal_revision: { Args: {p_id:string;p_revision:number;p_actor:string}; Returns: Database['public']['Tables']['contract_document_revisions']['Row'] };
      approve_contract_document_revision: { Args: {p_id:string;p_revision:number;p_actor:string}; Returns: Database['public']['Tables']['contract_document_revisions']['Row'] };
      sign_contract_document_revision: { Args: {p_id:string;p_revision:number;p_evidence:Json;p_actor:string}; Returns: Database['public']['Tables']['contract_document_revisions']['Row'] };
      replay_offline_quotation: { Args: {p_operation:string;p_actor:string;p_project:string;p_request:Json;p_recorded_at:string}; Returns: Json };
      sync_offline_quotation: { Args: {p_operation:string;p_actor:string;p_project:string;p_expected_revision:number;p_payload:Json;p_request:Json;p_recorded_at:string}; Returns: Json };
      update_agreement_contract: { Args: { p_project: string; p_revision: number; p_agreement: Json; p_terms: Json; p_template: string; p_actor: string }; Returns: Json };
      rename_project_client: { Args: { p_project: string; p_actor: string; p_client_name: string; p_expected_client_name: string }; Returns: Json };
      update_project_client_phone: { Args: { p_project: string; p_actor: string; p_mobile: string; p_expected_mobile: string | null }; Returns: Json };
      deliver_due_follow_up_notifications: { Args: Record<PropertyKey, never>; Returns: number };
      register_sales_project: { Args: { p_actor: string; p_payload: Json }; Returns: Json };
      register_old_sales_project: { Args: { p_actor: string; p_payload: Json }; Returns: Json };
      reactivate_client_project: { Args: { p_project: string; p_actor: string; p_note: string; p_expected_updated_at: string }; Returns: Json };
      save_catalog_prices: { Args: { p_changes: Json }; Returns: { id: string; price: number }[] };
      update_employee_profile_with_branch: {
        Args: { p_actor: string; p_employee: string; p_expected_updated_at: string; p_full_name: string; p_username: string; p_role: string; p_is_active: boolean; p_branch: string | null };
        Returns: Json;
      };
      update_employee_profile: {
        Args: { p_actor: string; p_employee: string; p_expected_updated_at: string; p_full_name: string; p_username: string; p_role: string; p_is_active: boolean };
        Returns: Json;
      };
      company_owner_ready: { Args: Record<PropertyKey, never>; Returns: boolean };
      sales_leadership_ready: { Args: Record<PropertyKey, never>; Returns: boolean };
      sync_field_change: { Args: { p_operation: string; p_actor: string; p_project: string; p_action: string; p_payload: Json; p_recorded_at: string; p_expected_updated_at: string | null }; Returns: Json };
      commercial_privacy_ready: { Args: Record<string, never>; Returns: boolean };
      advance_sales_flow: { Args: { p_project: string; p_action: string; p_revision: number; p_payload: Json; p_actor: string }; Returns: Database["public"]["Tables"]["sales_workflows"]["Row"] };
      sync_pending_skylight_requests: { Args: {p_project:string}; Returns: undefined };
      configure_skylight_engineer_routing: { Args: {p_scope:string;p_engineer:string;p_actor:string;p_expected_updated_at?:string|null}; Returns: Json };
      apply_skylight_engineer_routing: { Args: {p_project:string}; Returns: boolean };
      save_skylight_calculation: { Args: {p_project:string;p_opening:string;p_calculation_revision:number;p_workflow_revision:number;p_snapshot:Json;p_actor:string}; Returns: Database['public']['Tables']['skylight_calculations']['Row'] };
      complete_skylight_calculation: { Args: {p_project:string;p_opening:string;p_calculation_revision:number;p_workflow_revision:number;p_snapshot:Json;p_actor:string;p_selling_price_iqd:number;p_engine_version:string}; Returns: Database['public']['Tables']['skylight_calculations']['Row'] };
      save_quotation_with_opening_sizes: { Args: { p_project: string; p_revision: number; p_payload: Json; p_actor: string }; Returns: Database["public"]["Tables"]["sales_workflows"]["Row"] };
      delete_projects_as_admin: {
        Args: {
          target_project_ids: string[];
          actor_user_id: string;
        };
        Returns: Array<{ deleted_project_id: string }>;
      };
      create_measurement_request: {
        Args: {
          target_project_id: string;
          target_assignee_id?: string | null;
          target_preferred_at?: string | null;
          request_instructions?: string | null;
          actor_user_id?: string;
        };
        Returns: Database["public"]["Tables"]["measurement_requests"]["Row"];
      };
      advance_measurement_workflow: {
        Args: {
          target_request_id: string;
          workflow_action: string;
          actor_user_id?: string;
          action_note?: string | null;
        };
        Returns: Database["public"]["Tables"]["measurement_requests"]["Row"];
      };
      assign_measurement_request: {
        Args: {
          target_request_id: string;
          target_assignee_id: string;
          target_preferred_at?: string | null;
          assignment_note?: string | null;
          actor_user_id?: string;
        };
        Returns: Database["public"]["Tables"]["measurement_requests"]["Row"];
      };
      create_sales_follow_up_task: {
        Args: {
          target_project_id: string;
          target_task_type: string;
          target_due_at: string;
          target_assignee_id?: string | null;
          target_interval_source?: string;
          actor_user_id?: string;
        };
        Returns: Database["public"]["Tables"]["follow_up_tasks"]["Row"];
      };
      claim_sales_follow_up_task: {
        Args: {
          target_task_id: string;
          actor_user_id?: string;
        };
        Returns: Database["public"]["Tables"]["follow_up_tasks"]["Row"];
      };
      record_sales_follow_up_activity: {
        Args: {
          target_task_id: string;
          activity_method: string;
          activity_client_answered?: boolean | null;
          activity_client_response?: string | null;
          activity_internal_notes?: string | null;
          activity_outcome?: string | null;
          next_due_at?: string | null;
          complete_task?: boolean;
          actor_user_id?: string;
        };
        Returns: Database["public"]["Tables"]["follow_up_activities"]["Row"];
      };
      save_quotation_version_with_items: {
        Args: {
          p_quotation_id: string | null;
          p_project_id: string;
          p_client_id: string;
          p_quotation_discount_percent: number;
          p_subtotal: number;
          p_line_discount_total: number;
          p_quotation_discount_total: number;
          p_grand_total: number;
          p_pricing_source: string;
          p_notes: string | null;
          p_prepared_by_text: string | null;
          p_client_representative: string | null;
          p_created_by: string;
          p_items: Json;
        };
        Returns: Array<{
          id: string;
          quotation_number: string;
          version_id: string;
          version_number: number;
          version_status: string;
          created_at: string;
        }>;
      };
      transition_quotation_version: {
        Args: {
          target_version_id: string;
          transition_action: string;
          actor_user_id?: string;
        };
        Returns: Database["public"]["Tables"]["quotation_versions"]["Row"];
      };
      sign_contract_and_create_handoff: {
        Args: {
          target_contract_id: string;
          client_signature: string;
          client_name: string;
          client_signature_at: string;
          sales_signature: string;
          sales_name: string;
          sales_signature_at: string;
          actor_user_id?: string;
        };
        Returns: Array<{
          contract_id: string;
          handoff_id: string;
          handoff_status: string;
        }>;
      };
      update_sales_appointment_status: {
        Args: {
          target_appointment_id: string;
          target_status: string;
          completion_note?: string | null;
          actor_user_id?: string;
        };
        Returns: Database["public"]["Tables"]["appointments"]["Row"];
      };
    };
  };
};
