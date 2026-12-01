// Gerado de GET /automation/triggers e /automation/actions (produção, 2026-12-01).
// Regerar: scripts/gen-builder-catalog.mjs <pasta com triggers.json e actions.json>
export interface CatalogItem { name: string; group: string; config: string[]; actions?: number[]; external?: boolean }
export const TRIGGERS: Record<number, CatalogItem> = {
 "1": {
  "name": "Um cartão entrar em uma etapa",
  "group": "Cartão",
  "config": [
   "trigger_flow_step_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "2": {
  "name": "Um cartão sair de uma etapa",
  "group": "Cartão",
  "config": [
   "trigger_flow_step_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "3": {
  "name": "Um cartão for criado",
  "group": "Cartão",
  "config": [],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   13,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "4": {
  "name": "Um campo for editado no histórico do cartão",
  "group": "Campo",
  "config": [
   "trigger_field_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "5": {
  "name": "Uma hora específica do dia",
  "group": "Recorrência",
  "config": [
   "trigger_time_hour",
   "trigger_time_weekend"
  ],
  "actions": [
   0,
   3,
   13,
   52
  ]
 },
 "6": {
  "name": "Um dia específico da semana",
  "group": "Recorrência",
  "config": [
   "trigger_time_weekday"
  ],
  "actions": [
   0,
   3,
   13,
   52
  ]
 },
 "7": {
  "name": "Um dia específico do mês",
  "group": "Recorrência",
  "config": [
   "trigger_time_monthday"
  ],
  "actions": [
   0,
   3,
   13,
   52
  ]
 },
 "8": {
  "name": "Um dia específico do ano",
  "group": "Recorrência",
  "config": [
   "trigger_time_month",
   "trigger_time_monthday"
  ],
  "actions": [
   0,
   3,
   13,
   52
  ]
 },
 "9": {
  "name": "Uma etiqueta for adicionada",
  "group": "Etiqueta",
  "config": [
   "trigger_tag_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "10": {
  "name": "Uma etiqueta for removida",
  "group": "Etiqueta",
  "config": [
   "trigger_tag_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "11": {
  "name": "Um responsável for adicionado",
  "group": "Responsável",
  "config": [],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "12": {
  "name": "Um responsável for removido",
  "group": "Responsável",
  "config": [],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "13": {
  "name": "Um vencimento for adicionado",
  "group": "Data de Vencimento",
  "config": [],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "14": {
  "name": "Um vencimento for removido",
  "group": "Data de Vencimento",
  "config": [],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "15": {
  "name": "Um comentário foi inserido",
  "group": "Comentário",
  "config": [],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "16": {
  "name": "Todos os cartões filhos forem movidos",
  "group": "Cartão",
  "config": [
   "trigger_flow_target_id",
   "trigger_flow_step_target_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "17": {
  "name": "Uma data de vencimento está vencida",
  "group": "Data de Vencimento",
  "config": [
   "trigger_days_after_due"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "18": {
  "name": "Uma data de vencimento está próxima de vencer",
  "group": "Data de Vencimento",
  "config": [
   "trigger_days_before_due"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "19": {
  "name": "Qualquer cartão filho for movido",
  "group": "Cartão",
  "config": [
   "trigger_flow_target_id",
   "trigger_flow_step_target_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "20": {
  "name": "Um botão for clicado",
  "group": "Cartão",
  "config": [
   "trigger_button_field_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "21": {
  "name": "Um novo e-mail for recebido em um cartão",
  "group": "Cartão",
  "config": [],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 },
 "22": {
  "name": "Nova atividade no cartão",
  "group": "Cartão",
  "config": [
   "trigger_log_type_id"
  ],
  "actions": [
   -1,
   1,
   2,
   4,
   5,
   6,
   7,
   8,
   9,
   10,
   11,
   12,
   14,
   15,
   16,
   19,
   21,
   22,
   23,
   25,
   26,
   27,
   38,
   41,
   42,
   43,
   44,
   46,
   47,
   49,
   51,
   52,
   53,
   56,
   58
  ]
 }
};
export const ACTIONS: Record<number, CatalogItem> = {
 "1": {
  "name": "Enviar um novo e-mail",
  "group": "E-mail",
  "config": [
   "action_email_to",
   "action_email_subject",
   "action_email_message",
   "action_email_from_name",
   "action_email_from_email",
   "action_email_cc",
   "action_email_cco",
   "action_email_attachment"
  ],
  "external": false
 },
 "3": {
  "name": "Criar um novo cartão",
  "group": "Cartão",
  "config": [
   "action_new_card"
  ],
  "external": false
 },
 "4": {
  "name": "Criar um novo cartão",
  "group": "Cartão",
  "config": [
   "action_flow_id",
   "action_new_card"
  ],
  "external": false
 },
 "5": {
  "name": "Adicionar uma etiqueta",
  "group": "Etiqueta",
  "config": [
   "action_tag_id"
  ],
  "external": false
 },
 "6": {
  "name": "Remover uma etiqueta",
  "group": "Etiqueta",
  "config": [
   "action_tag_id"
  ],
  "external": false
 },
 "7": {
  "name": "Adicionar um responsável",
  "group": "Responsável",
  "config": [
   "action_user_id"
  ],
  "external": false
 },
 "8": {
  "name": "Remover um responsável",
  "group": "Responsável",
  "config": [
   "action_has_log"
  ],
  "external": false
 },
 "9": {
  "name": "Arquivar um cartão",
  "group": "Cartão",
  "config": [
   "action_has_log"
  ],
  "external": false
 },
 "10": {
  "name": "Mover um cartão",
  "group": "Cartão",
  "config": [
   "action_flow_step_id",
   "action_ignore_step_relationship"
  ],
  "external": false
 },
 "11": {
  "name": "Criar um novo cartão filho conectado",
  "group": "Cartão",
  "config": [
   "action_flow_field_id",
   "action_new_card_child_warning"
  ],
  "external": false
 },
 "13": {
  "name": "Arquivar todos cartões de uma etapa",
  "group": "Cartão",
  "config": [
   "action_flow_step_id"
  ],
  "external": false
 },
 "14": {
  "name": "Remover uma data de vencimento",
  "group": "Data de Vencimento",
  "config": [
   "action_has_log"
  ],
  "external": false
 },
 "15": {
  "name": "Adicionar uma data de vencimento",
  "group": "Data de Vencimento",
  "config": [
   "action_due_value_type",
   "action_due_value_fixed",
   "action_due_value_field",
   "action_due_unit",
   "action_due_date_base",
   "action_due_date_base_bd"
  ],
  "external": false
 },
 "16": {
  "name": "Criar uma cópia do cartão",
  "group": "Cartão",
  "config": [
   "action_copy_next_steps",
   "action_copy_user",
   "action_copy_followers",
   "action_copy_due_date",
   "action_copy_tags",
   "action_copy_comments",
   "action_copy_attachments",
   "action_copy_checklists"
  ],
  "external": false
 },
 "17": {
  "name": "Enviar uma mensagem em um canal",
  "group": "Mensagem",
  "config": [
   "action_discord_server",
   "action_discord_channel",
   "action_discord_message"
  ],
  "external": false
 },
 "18": {
  "name": "Enviar uma documento para assinatura",
  "group": "Documento",
  "config": [
   "action_d4sign_safe",
   "action_d4sign_folder",
   "action_d4sign_file",
   "action_d4sign_email",
   "action_d4sign_phone",
   "action_d4sign_send_to_sign",
   "action_d4sign_send_message",
   "action_d4sign_file_signed"
  ],
  "external": false
 },
 "19": {
  "name": "Mover todos os cartões filhos",
  "group": "Cartão",
  "config": [
   "action_flow_field_id",
   "action_flow_step_target_id"
  ],
  "external": false
 },
 "20": {
  "name": "Transformar Texto em PDF",
  "group": "Documento",
  "config": [
   "action_text_to_pdf_title",
   "action_text_to_pdf_include_toc",
   "action_text_to_pdf_content",
   "action_text_to_pdf_ai_edit_prompt",
   "action_text_to_pdf_attachment_field"
  ],
  "external": false
 },
 "21": {
  "name": "Atualizar o saldo de um campo",
  "group": "Cadastro",
  "config": [
   "action_transaction_parent_field_id",
   "action_transaction_child_field_id",
   "action_transaction_type",
   "action_transaction_value_field_id"
  ],
  "external": false
 },
 "24": {
  "name": "Enviar uma documento para assinatura",
  "group": "Documento",
  "config": [
   "action_docusign_file",
   "action_docusign_name",
   "action_docusign_email",
   "action_docusign_send_to_sign",
   "action_docusign_set_positioning",
   "action_docusign_subject",
   "action_docusign_send_message",
   "action_docusign_file_signed",
   "action_docusign_set_anchor",
   "action_docusign_order",
   "action_docusign_set_workflow_id",
   "action_docusign_assigned_editor"
  ],
  "external": false
 },
 "25": {
  "name": "Criar um comentário",
  "group": "Cartão",
  "config": [
   "action_comment_text",
   "action_comment_user_to_notify"
  ],
  "external": false
 },
 "26": {
  "name": "Criar um novo registro filho conectado",
  "group": "Cadastro",
  "config": [
   "action_register_field_id",
   "action_new_register_child_warning"
  ],
  "external": false
 },
 "27": {
  "name": "Criar um super agente de IA",
  "group": "IA",
  "config": [
   "action_ai_field_items_id",
   "action_ai_prompt",
   "action_ai_attachment",
   "action_ai_agent_id",
   "action_add_context_comment",
   "action_add_context_email",
   "action_add_context_checklist",
   "action_add_context_moviment"
  ],
  "external": false
 },
 "29": {
  "name": "Criar novo Cliente",
  "group": "Documentos Fiscais",
  "config": [
   "action_spedy_customer_name",
   "action_spedy_customer_legal_name",
   "action_spedy_customer_federal_tax_number",
   "action_spedy_customer_state_tax_number",
   "action_spedy_customer_city_tax_number",
   "action_spedy_customer_email",
   "action_spedy_customer_address_street",
   "action_spedy_customer_address_district",
   "action_spedy_customer_address_postal_code",
   "action_spedy_customer_address_number",
   "action_spedy_customer_address_additional_information",
   "action_spedy_customer_address_city",
   "action_spedy_customer_address_country",
   "action_spedy_customer_address_city_name",
   "action_spedy_customer_id_back"
  ],
  "external": false
 },
 "30": {
  "name": "Criar um agente de desenvolvimento",
  "group": "Desenvolvimento",
  "config": [
   "action_cursor_agent_name",
   "action_cursor_agent_instruction",
   "action_cursor_repository_url",
   "action_cursor_repository_branch",
   "action_cursor_agent_context_fields",
   "action_cursor_agent_response_field",
   "action_cursor_agent_id_field",
   "action_cursor_agent_link_field",
   "action_cursor_auto_create_pr",
   "action_cursor_branch_name"
  ],
  "external": false
 },
 "31": {
  "name": "Obter status do agente",
  "group": "Desenvolvimento",
  "config": [
   "action_cursor_get_agent_id",
   "action_cursor_status_field",
   "action_cursor_branch_name_field",
   "action_cursor_pr_url_field"
  ],
  "external": false
 },
 "32": {
  "name": "Adicionar follow-up ao agente",
  "group": "Desenvolvimento",
  "config": [
   "action_cursor_followup_agent_id",
   "action_cursor_followup_text"
  ],
  "external": false
 },
 "33": {
  "name": "Criar novo contato (subscriber)",
  "group": "Comunicação / Chatbots",
  "config": [
   "action_manychat_first_name",
   "action_manychat_last_name",
   "action_manychat_phone",
   "action_manychat_email",
   "action_manychat_gender",
   "action_manychat_has_opt_in_sms",
   "action_manychat_has_opt_in_email",
   "action_manychat_consent_phrase",
   "action_manychat_subscriber_id_field"
  ],
  "external": false
 },
 "34": {
  "name": "Adicionar tag a um contato",
  "group": "Comunicação / Chatbots",
  "config": [
   "action_manychat_subscriber_id",
   "action_manychat_tag_id",
   "action_manychat_last_tag_field"
  ],
  "external": false
 },
 "35": {
  "name": "Criar Evento no Google Calendar",
  "group": "Calendário",
  "config": [
   "action_gcalendar_event_title",
   "action_gcalendar_event_description",
   "action_gcalendar_event_start",
   "action_gcalendar_event_end",
   "action_gcalendar_enable_meet",
   "action_gcalendar_meet_link_field",
   "action_gcalendar_attendees",
   "action_gcalendar_event_id_field",
   "action_gcalendar_event_link_field"
  ],
  "external": false
 },
 "36": {
  "name": "Criar pedido",
  "group": "Documentos Fiscais",
  "config": [
   "action_spedy_customer_name",
   "action_spedy_customer_legal_name",
   "action_spedy_customer_federal_tax_number",
   "action_spedy_customer_state_tax_number",
   "action_spedy_customer_city_tax_number",
   "action_spedy_customer_email",
   "action_spedy_customer_phone",
   "action_spedy_customer_mobile_phone",
   "action_spedy_customer_address_street",
   "action_spedy_customer_address_district",
   "action_spedy_customer_address_postal_code",
   "action_spedy_customer_address_number",
   "action_spedy_customer_address_additional_information",
   "action_spedy_customer_address_city_code",
   "action_spedy_customer_address_city_name",
   "action_spedy_customer_address_city_state",
   "action_spedy_customer_address_country_name",
   "action_spedy_customer_address_country_code",
   "action_spedy_order_amount",
   "action_spedy_order_date",
   "action_spedy_invoice_additional_information",
   "action_spedy_item_description",
   "action_spedy_item_quantity",
   "action_spedy_item_price",
   "action_spedy_item_amount",
   "action_spedy_item_product_name",
   "action_spedy_item_product_code",
   "action_spedy_item_product_price",
   "action_spedy_order_id_back",
   "action_spedy_order_status_back",
   "action_spedy_invoice_id_back",
   "action_spedy_invoice_status_back",
   "action_spedy_invoice_rps_number_back",
   "action_spedy_invoice_pdf_back",
   "action_spedy_invoice_authorization_date_back"
  ],
  "external": false
 },
 "37": {
  "name": "Emitir Boleto",
  "group": "Financeiro",
  "config": [
   "action_banco_inter_seu_numero",
   "action_banco_inter_valor_nominal",
   "action_banco_inter_data_vencimento",
   "action_banco_inter_num_dias_agenda",
   "action_banco_inter_pagador_cpf_cnpj",
   "action_banco_inter_pagador_nome",
   "action_banco_inter_pagador_endereco",
   "action_banco_inter_pagador_cidade",
   "action_banco_inter_pagador_uf",
   "action_banco_inter_pagador_cep",
   "action_banco_inter_pagador_numero",
   "action_banco_inter_pagador_complemento",
   "action_banco_inter_pagador_bairro",
   "action_banco_inter_mensagem_linha1",
   "action_banco_inter_mensagem_linha2",
   "action_banco_inter_mensagem_linha3",
   "action_banco_inter_mensagem_linha4",
   "action_banco_inter_mensagem_linha5",
   "action_banco_inter_codigo_solicitacao_field",
   "action_banco_inter_nosso_numero_field",
   "action_banco_inter_codigo_barras_field",
   "action_banco_inter_link_boleto_field"
  ],
  "external": true
 },
 "38": {
  "name": "Transformar Texto em PDF",
  "group": "Documento",
  "config": [
   "action_text_to_pdf_title",
   "action_text_to_pdf_include_toc",
   "action_text_to_pdf_content",
   "action_text_to_pdf_ai_edit_prompt",
   "action_text_to_pdf_attachment_field"
  ],
  "external": false
 },
 "39": {
  "name": "Atualizar informações do Boleto",
  "group": "Financeiro",
  "config": [
   "action_banco_inter_codigo_solicitacao_dynamic_field",
   "action_banco_inter_output_pdf_attachment_field",
   "action_banco_inter_output_situacao_field",
   "action_banco_inter_output_valor_total_recebido_field",
   "action_banco_inter_output_codigo_barras_field",
   "action_banco_inter_output_linha_digitavel_field",
   "action_banco_inter_output_pix_copia_cola_field"
  ],
  "external": true
 },
 "41": {
  "name": "Adicionar uma recorrência ao cartão",
  "group": "Data de Vencimento",
  "config": [
   "action_recurrence_date_base",
   "action_recurrence_config",
   "action_recurrence_behavior"
  ],
  "external": false
 },
 "44": {
  "name": "Preencher campos com Auto Completar",
  "group": "Campo",
  "config": [
   "action_has_log"
  ],
  "external": false
 },
 "46": {
  "name": "Preencher campo do fluxo",
  "group": "Campo",
  "config": [
   "action_fill_field_id",
   "action_fill_field_value"
  ],
  "external": false
 },
 "47": {
  "name": "Vincular cartão filho por filtro",
  "group": "Cartão",
  "config": [
   "action_flow_target_id",
   "action_filter_schema",
   "action_link_limit"
  ],
  "external": false
 },
 "49": {
  "name": "Remover recorrência do cartão",
  "group": "Data de Vencimento",
  "config": [
   "action_has_log"
  ],
  "external": false
 },
 "50": {
  "name": "Arquivar documento no Liquid Suite (GED)",
  "group": "GED",
  "config": [
   "action_liquid_profile_id",
   "action_liquid_attachment_field",
   "action_liquid_metadata",
   "action_liquid_rename",
   "action_liquid_separator",
   "action_on_success_move_step_id"
  ],
  "external": false
 },
 "51": {
  "name": "Fazer uma requisição HTTPS",
  "group": "Internet",
  "config": [
   "rest_config"
  ],
  "external": false
 },
 "52": {
  "name": "Executar agente",
  "group": "IA",
  "config": [
   "action_agent_id",
   "action_agent_instruction"
  ],
  "external": false
 },
 "53": {
  "name": "Preencher um campo dos cartões ou registros conectados",
  "group": "Campo",
  "config": [
   "action_connected_flow_field_id",
   "action_fill_field_id",
   "action_fill_field_value"
  ],
  "external": false
 },
 "54": {
  "name": "Emitir NFS-e (empresa do cadastro)",
  "group": "Documentos Fiscais",
  "config": [
   "action_spedy_issuer_field",
   "action_spedy_issuer_receiver_name",
   "action_spedy_issuer_receiver_legal_name",
   "action_spedy_issuer_receiver_federal_tax_number",
   "action_spedy_issuer_receiver_email",
   "action_spedy_issuer_receiver_address_street",
   "action_spedy_issuer_receiver_address_number",
   "action_spedy_issuer_receiver_address_district",
   "action_spedy_issuer_receiver_address_postal_code",
   "action_spedy_issuer_receiver_address_city_code",
   "action_spedy_issuer_receiver_address_city_name",
   "action_spedy_issuer_receiver_address_city_state",
   "action_spedy_issuer_description",
   "action_spedy_issuer_amount",
   "action_spedy_issuer_issued_on",
   "action_spedy_issuer_effective_date",
   "action_spedy_issuer_city_service_code",
   "action_spedy_issuer_federal_service_code",
   "action_spedy_issuer_location",
   "action_spedy_issuer_tax_location",
   "action_spedy_issuer_intermediary_name",
   "action_spedy_issuer_intermediary_federal_tax_number",
   "action_spedy_issuer_iss_withheld",
   "action_spedy_issuer_iss_rate",
   "action_spedy_issuer_iss_amount",
   "action_spedy_issuer_ir_withheld",
   "action_spedy_issuer_ir_rate",
   "action_spedy_issuer_ir_amount",
   "action_spedy_issuer_pis_withheld",
   "action_spedy_issuer_pis_rate",
   "action_spedy_issuer_pis_amount",
   "action_spedy_issuer_cofins_withheld",
   "action_spedy_issuer_cofins_rate",
   "action_spedy_issuer_cofins_amount",
   "action_spedy_issuer_csll_withheld",
   "action_spedy_issuer_csll_rate",
   "action_spedy_issuer_csll_amount",
   "action_spedy_issuer_inss_withheld",
   "action_spedy_issuer_inss_rate",
   "action_spedy_issuer_inss_amount",
   "action_spedy_issuer_send_email_to_customer",
   "action_spedy_issuer_invoice_id_back",
   "action_spedy_issuer_invoice_status_back",
   "action_spedy_issuer_invoice_number_back",
   "action_spedy_issuer_invoice_rps_number_back",
   "action_spedy_issuer_invoice_issued_on_back",
   "action_spedy_issuer_invoice_authorization_date_back",
   "action_spedy_issuer_invoice_pdf_back",
   "action_spedy_issuer_error_back"
  ],
  "external": false
 },
 "55": {
  "name": "Criar venda (empresa do cadastro)",
  "group": "Documentos Fiscais",
  "config": [
   "action_spedy_issuer_field",
   "action_spedy_customer_name",
   "action_spedy_customer_legal_name",
   "action_spedy_customer_federal_tax_number",
   "action_spedy_customer_state_tax_number",
   "action_spedy_customer_city_tax_number",
   "action_spedy_customer_email",
   "action_spedy_customer_phone",
   "action_spedy_customer_mobile_phone",
   "action_spedy_customer_address_street",
   "action_spedy_customer_address_district",
   "action_spedy_customer_address_postal_code",
   "action_spedy_customer_address_number",
   "action_spedy_customer_address_additional_information",
   "action_spedy_customer_address_city_code",
   "action_spedy_customer_address_city_name",
   "action_spedy_customer_address_city_state",
   "action_spedy_customer_address_country_name",
   "action_spedy_customer_address_country_code",
   "action_spedy_order_amount",
   "action_spedy_order_date",
   "action_spedy_invoice_additional_information",
   "action_spedy_item_description",
   "action_spedy_item_quantity",
   "action_spedy_item_price",
   "action_spedy_item_amount",
   "action_spedy_item_product_name",
   "action_spedy_item_product_code",
   "action_spedy_item_product_price",
   "action_spedy_order_id_back",
   "action_spedy_order_status_back",
   "action_spedy_order_url_back",
   "action_spedy_invoice_id_back",
   "action_spedy_invoice_status_back",
   "action_spedy_invoice_number_back",
   "action_spedy_invoice_rps_number_back",
   "action_spedy_invoice_issued_on_back",
   "action_spedy_invoice_authorization_date_back",
   "action_spedy_invoice_pdf_back",
   "action_spedy_issuer_error_back"
  ],
  "external": false
 },
 "56": {
  "name": "Enviar notificação no WhatsApp",
  "group": "Comunicação",
  "config": [
   "action_whatsapp_channel",
   "action_whatsapp_template",
   "action_whatsapp_to",
   "action_whatsapp_params",
   "action_whatsapp_header_param",
   "action_whatsapp_button_params"
  ],
  "external": false
 },
 "58": {
  "name": "Vincular registro por filtro",
  "group": "Cadastro",
  "config": [
   "action_register_link_field_id",
   "action_filter_schema",
   "action_register_link_limit"
  ],
  "external": false
 }
};
