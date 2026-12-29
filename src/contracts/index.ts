import type { CangeResolvedConfig } from "../client/config.js";
import type { CangeClient } from "../client/http.js";

import { createAgentHeadContracts } from "./agentHead.js";
import { createArtifactsContracts } from "./artifacts.js";
import { createDocumentsContracts } from "./documents.js";
import { createAttachmentsContracts } from "./attachments.js";
import { createCardsContracts } from "./cards.js";
import { createChecklistsContracts } from "./checklists.js";
import { createCommentsContracts } from "./comments.js";
import { createConditionalsContracts } from "./conditionals.js";
import { createDiscoveryContracts } from "./discovery.js";
import { createEmailsContracts } from "./emails.js";
import { createFieldsContracts } from "./fields.js";
import { createFlowCardsContracts } from "./flowCards.js";
import { createFlowQueryContracts } from "./flowQuery.js";
import { createFlowV2BuildContracts } from "./flowV2Build.js";
import { createFlowViewsContracts } from "./flowViews.js";
import { createFlowsContracts } from "./flows.js";
import { createActivityContracts } from "./activity.js";
import { createIndicatorsContracts } from "./indicators.js";
import { createNotificationsContracts } from "./notifications.js";
import { createPayloadBuilderContracts } from "./payload-builder.js";
import { createRegisterQueryContracts } from "./registerQuery.js";
import { createRegisterStatementContracts } from "./registerStatement.js";
import { createRegistersContracts } from "./registers.js";
import { createResourceAccessContracts } from "./resourceAccess.js";
import { createScheduleProposalContracts } from "./scheduleProposal.js";
import { createApiToolProposalContracts } from "./apiToolProposal.js";
import { createTimeTrackingContracts } from "./timeTracking.js";
import { createUsersContracts } from "./users.js";
import { createWhatsappContracts } from "./whatsapp.js";

export function createContracts(params: { client: CangeClient; config: CangeResolvedConfig }) {
  const discovery = createDiscoveryContracts(params);
  const flows = createFlowsContracts(params.client);
  const fields = createFieldsContracts(params.client);
  const cards = createCardsContracts(params.client);
  const checklists = createChecklistsContracts(params.client);
  const comments = createCommentsContracts(params.client);
  const emails = createEmailsContracts(params.client);
  const whatsapp = createWhatsappContracts(params.client);
  const notifications = createNotificationsContracts(params.client);
  const attachments = createAttachmentsContracts(params.client);
  const artifacts = createArtifactsContracts(params.client);
  const documents = createDocumentsContracts(params.client);
  const agentHead = createAgentHeadContracts(params.client);
  const resourceAccess = createResourceAccessContracts(params.client);
  const scheduleProposal = createScheduleProposalContracts(params.client);
  const apiToolProposal = createApiToolProposalContracts(params.client);
  const registers = createRegistersContracts(params.client);
  const registerQuery = createRegisterQueryContracts({ client: params.client, fields });
  const timeTracking = createTimeTrackingContracts(params.client);
  const users = createUsersContracts(params.client);
  const flowV2Build = createFlowV2BuildContracts(params.client);
  const conditionals = createConditionalsContracts({ client: params.client, users, registerQuery, cards });
  const flowQuery = createFlowQueryContracts(params.client);
  const flowViews = createFlowViewsContracts(params.client);
  const indicators = createIndicatorsContracts(params.client);
  const activity = createActivityContracts(params.client);
  const registerStatement = createRegisterStatementContracts(params.client);
  const flowCards = createFlowCardsContracts({ cards, flows, flowQuery });
  const payloadBuilder = createPayloadBuilderContracts({
    flows,
    fields,
    registers
  });

  const readOnly = {
    getMyFlows: discovery.getMyFlows,
    getMyRegisters: discovery.getMyRegisters,
    getMyTasks: discovery.getMyTasks,
    getNotificationsByUser: discovery.getNotificationsByUser,
    getFlow: flows.getFlow,
    getRegister: registers.getRegister,
    getRegisterEntries: registerQuery.getRegisterEntries,
    getRegisterEntry: registerQuery.getRegisterEntry,
    locateRegisterEntry: registerQuery.locateRegisterEntry,
    getRegisterEngineStatus: registerQuery.getRegisterEngineStatus,
    getFieldsByFlow: fields.getFieldsByFlow,
    getFieldsByRegister: fields.getFieldsByRegister,
    getFlowInitFormFields: payloadBuilder.getFlowInitFormFields,
    getFlowStepFormFields: payloadBuilder.getFlowStepFormFields,
    getRegisterFormFields: payloadBuilder.getRegisterFormFields,
    getRequiredFlowFields: payloadBuilder.getRequiredFlowFields,
    getRequiredFlowStepFields: payloadBuilder.getRequiredFlowStepFields,
    getRequiredRegisterFields: payloadBuilder.getRequiredRegisterFields,
    buildCardCreationTemplate: payloadBuilder.buildCardCreationTemplate,
    buildCardStepMoveTemplate: payloadBuilder.buildCardStepMoveTemplate,
    buildRegisterCreationTemplate: payloadBuilder.buildRegisterCreationTemplate,
    validateValuesAgainstFields: payloadBuilder.validateValuesAgainstFields,
    getCard: cards.getCard,
    locateCard: cards.locateCard,
    listCardsByFlow: cards.listCardsByFlow,
    listAllCardsByFlow: cards.listAllCardsByFlow,
    getPreAnswer: cards.getPreAnswer,
    getCardMovements: cards.getCardMovements,
    // R3-F4: POST, mas LEITURA (o autocompletar de vínculo da tela; liberado no dry-run forçado).
    getAutoCompleteByRegister: cards.getAutoCompleteByRegister,
    fetchFlowCards: flowCards.fetchFlowCards,
    resolveQueryEngine: flowCards.resolveQueryEngine,
    queryFlowV2: flowQuery.queryFlowV2,
    queryFlowV2All: flowQuery.queryFlowV2All,
    aggregateFlowV2: flowQuery.aggregateFlowV2,
    getQueryEngineStatus: flowQuery.getQueryEngineStatus,
    listFlowViews: flowViews.listFlowViews,
    getFlowView: flowViews.getFlowView,
    // #1352364: indicadores do painel (o cálculo é POST, mas LEITURA; READ_VIA_POST no back).
    listIndicators: indicators.listIndicators,
    getIndicator: indicators.getIndicator,
    // #1604641: horas lançadas no cartão.
    listTimeTrackingByCard: timeTracking.listTimeTrackingByCard,
    // #1667677: atividades do cartão e do fluxo.
    getActivitySummary: activity.getActivitySummary,
    // #1667679: movimentações de saldo de um registro.
    getRegisterStatement: registerStatement.getRegisterStatement,
    getCardRelationship: cards.getCardRelationship,
    getCardAttachmentDownloads: attachments.getCardAttachmentDownloads,
    getArtifactsByCard: artifacts.getArtifactsByCard,
    getArtifactsBySession: artifacts.getArtifactsBySession,
    getArtifactSource: artifacts.getArtifactSource,
    listDocuments: documents.listDocuments,
    getDocument: documents.getDocument,
    // Conferência do publish: POST, mas LEITURA (não grava; READ_VIA_POST no back).
    validateArtifact: artifacts.validateArtifact,
    // Rodada 5: a PRÓPRIA cabeça do agente (índice e um arquivo por vez).
    getAgentHead: agentHead.getAgentHead,
    getAgentHeadDoc: agentHead.getAgentHeadDoc,
    getAgentHeadPlaybook: agentHead.getAgentHeadPlaybook,
    // Rodada 6: catálogo de NOMES de fluxos e cadastros (sem conteúdo).
    getAgentCatalog: resourceAccess.getAgentCatalog,
    // Bancada F2-F6 (t06): o catálogo pelo número (lista do tipo filtrada pelo id).
    findAgentCatalogById: resourceAccess.findAgentCatalogById,
    getRegisterFormAnswer: registers.getRegisterFormAnswer,
    // P5 (05/10): usuários da empresa para campo de usuário e menção por nome/e-mail.
    listCompanyUsers: users.listCompanyUsers,
    // R4-P1: a lista do campo de usuário da tela (GET /user/by-flow?form_id).
    listUsersByForm: users.listUsersByForm,
    // v9 (g): o seletor de responsável do cartão (GET /user/by-flow?id_flow) e as etiquetas do fluxo.
    listUsersByFlow: users.listUsersByFlow,
    listFlowTags: cards.listFlowTags,
    // POP-1 (revisão 4): os cartões conectados que o combo da tela carrega (POST, mas LEITURA).
    getCardsByIds: cards.getCardsByIds,
    // POP-2 (revisão 4): o autocompletar da tela ao abrir o cartão (POST, mas LEITURA).
    getAutoCompleteByCards: cards.getAutoCompleteByCards,
    // POP-1 (revisão 4): o anexo como o campo da tela o carrega (GET /attachment).
    getAttachment: attachments.getAttachment,
    // C2 (onda 1): anexos por id (POST, mas LEITURA) e um anexo para baixar.
    getAttachmentsByIds: attachments.getAttachmentsByIds,
    getAttachmentDownload: attachments.getAttachmentDownload,
    listCommentsByCard: comments.listCommentsByCard,
    listCardEmails: emails.listCardEmails,
    getCardEmail: emails.getCardEmail,
    // #1647180: a conversa de WhatsApp do cartão (conversas e mensagens, só leitura).
    listCardWhatsappConversations: whatsapp.listCardWhatsappConversations,
    listWhatsappMessages: whatsapp.listWhatsappMessages,
    flowBuildPing: flowV2Build.ping,
    listFlowBuildFieldTypes: flowV2Build.listFieldTypes,
    getFlowBuildFieldTypeDescriptor: flowV2Build.getFieldTypeDescriptor,
    listFlowBuildStepRelationshipsByFlow: flowV2Build.listStepRelationshipsByFlow,
    listFlowBuildStepRelationshipsFromStep: flowV2Build.listStepRelationshipsFromStep,
    // Condicionais: `prepare*` só lê e valida (é o dry-run); quem grava está em `mutations`.
    listFlowBuildConditionals: conditionals.listConditionals,
    prepareFlowBuildConditionalCreate: conditionals.prepareConditionalCreate,
    prepareFlowBuildConditionalUpdate: conditionals.prepareConditionalUpdate
  };

  const mutations = {
    createCard: cards.createCard,
    updateCard: cards.updateCard,
    updateCardValues: cards.updateCardValues,
    // Card 1597270: rascunho da etapa atual (o autosave da tela) e checklist do cartão.
    saveStepDraft: cards.saveStepDraft,
    createChecklist: checklists.createChecklist,
    addChecklistItem: checklists.addChecklistItem,
    updateChecklistItem: checklists.updateChecklistItem,
    moveCardStep: cards.moveCardStep,
    moveCardStepWithValues: cards.moveCardStepWithValues,
    addCardLabel: cards.addCardLabel,
    removeCardLabel: cards.removeCardLabel,
    addChildCard: cards.addChildCard,
    readNotification: notifications.readNotification,
    createCardComment: comments.createCardComment,
    uploadAttachment: attachments.uploadAttachment,
    getCardTabAttachments: attachments.getCardTabAttachments,
    linkAttachmentToCard: attachments.linkAttachmentToCard,
    publishArtifact: artifacts.publishArtifact,
    createDocument: documents.createDocument,
    createDocumentFromArtifact: documents.createDocumentFromArtifact,
    saveDocumentDraft: documents.saveDocumentDraft,
    // Rodada 5: cria o PEDIDO de aprovação da mudança na própria cabeça (o dono aplica).
    proposeHeadChange: agentHead.proposeHeadChange,
    // Rodada 6: cria o PEDIDO de acesso a um fluxo ou cadastro (quem pode convidar decide).
    requestResourceAccess: resourceAccess.requestResourceAccess,
    // D3: cria o PEDIDO de uma rotina do próprio agente (quem administra o agente aprova).
    proposeSchedule: scheduleProposal.proposeSchedule,
    // Onda 3 (bloco D): cria o PEDIDO de uma ferramenta de API (quem administra o agente revisa e aprova).
    proposeApiTool: apiToolProposal.proposeApiTool,
    createRegister: registers.createRegister,
    updateRegister: registers.updateRegister,
    createTimeTracking: timeTracking.createTimeTracking,
    createFlowBuildFlow: flowV2Build.createFlow,
    updateFlowBuildFlow: flowV2Build.updateFlow,
    createFlowBuildStep: flowV2Build.createStep,
    updateFlowBuildStep: flowV2Build.updateStep,
    reorderFlowBuildStep: flowV2Build.reorderStep,
    createFlowBuildFieldByStep: flowV2Build.createFieldByStep,
    createFlowBuildFieldByForm: flowV2Build.createFieldByForm,
    patchFlowBuildFieldByFlow: flowV2Build.patchFieldByFlow,
    patchFlowBuildFieldByStep: flowV2Build.patchFieldByStep,
    patchFlowBuildFieldByForm: flowV2Build.patchFieldByForm,
    deleteFlowBuildFieldByFlow: flowV2Build.deleteFieldByFlow,
    deleteFlowBuildFieldByStep: flowV2Build.deleteFieldByStep,
    upsertFlowBuildStepRelationship: flowV2Build.upsertStepRelationship,
    createFlowBuildConditional: conditionals.createConditional,
    updateFlowBuildConditional: conditionals.updateConditional
  };

  return {
    authenticate: discovery.authenticate,
    ...readOnly,
    ...mutations,
    readOnly,
    mutations
  };
}

export type CangeContracts = ReturnType<typeof createContracts>;
