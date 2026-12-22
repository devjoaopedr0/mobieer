import path from "path";
import fs from "fs";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env";
import authRoutes from "./modules/auth/auth.routes";
import usersRoutes from "./modules/users/users.routes";
import productsRoutes from "./modules/products/products.routes";
import categoriesRoutes from "./modules/categories/categories.routes";
import suppliersRoutes from "./modules/suppliers/suppliers.routes";
import warehousesRoutes from "./modules/warehouses/warehouses.routes";
import stockRoutes from "./modules/stock/stock.routes";
import inventoryRoutes from "./modules/inventory/inventory.routes";
import requisitionsRoutes from "./modules/requisitions/requisitions.routes";
import reportsRoutes from "./modules/reports/reports.routes";
import dashboardRoutes from "./modules/dashboard/dashboard.routes";
import notificationsRoutes from "./modules/notifications/notifications.routes";
import auditRoutes from "./modules/audit/audit.routes";
import searchRoutes from "./modules/search/search.routes";
import settingsRoutes from "./modules/settings/settings.routes";
import stockOperationsRoutes from "./modules/stock-operations/stock-operations.routes";
import activitiesRoutes from "./modules/activities/activities.routes";
import agendaRoutes from "./modules/agenda/agenda.routes";
import organizationRoutes from "./modules/organization/organization.routes";
import businessRoutes from "./modules/business/business.routes";
import documentsRoutes from "./modules/documents/documents.routes";
import portalRoutes from "./modules/portal/portal.routes";
import contractorsRoutes from "./modules/contractors/contractors.routes";
import hrRoutes from "./modules/hr/hr.routes";
import financeRoutes from "./modules/finance/finance.routes";
import templatesRoutes from "./modules/templates/templates.routes";
import commercialRoutes from "./modules/commercial/commercial.routes";
import briefingRoutes from "./modules/briefing/briefing.routes";
import appliancesRoutes from "./modules/appliances/appliances.routes";
import measurementsRoutes from "./modules/measurements/measurements.routes";
import techProjectRoutes from "./modules/techproject/techproject.routes";
import productionRoutes from "./modules/production/production.routes";
import shopFloorRoutes from "./modules/production/shopfloor.routes";
import productionLabelRoutes from "./modules/production/labels.routes";
import installationScheduleRoutes from "./modules/production/installation-schedule.routes";
import materialsListRoutes from "./modules/production/materials-list.routes";
import techFolderRoutes from "./modules/techproject/tech-folder.routes";
import deliveryTermRoutes from "./modules/production/delivery-term.routes";
import weekPlanRoutes from "./modules/production/week-plan.routes";
import assistantRoutes from "./modules/ai/assistant.routes";
import renderRoutes from "./modules/render/render.routes";
import financeExtrasRoutes from "./modules/finance/finance-extras.routes";
import financeOpenBalancesRoutes from "./modules/finance/open-balances.routes";
import cepRoutes from "./modules/cep/cep.routes";
import productionFilesRoutes from "./modules/production/production-files.routes";
import descriptiveRoutes from "./modules/descriptive/descriptive.routes";
import productionReworkRoutes from "./modules/production/production-rework.routes";
import measurementDrawingsRoutes from "./modules/measurements/measurement-drawings.routes";
import overviewRoutes from "./modules/overview/overview.routes";
import financePlannerRoutes from "./modules/finance/finance-planner.routes";
import purchaseReceiptRoutes from "./modules/finance/purchase-receipt.routes";
import contractorAttendanceRoutes from "./modules/contractors/attendance.routes";
import projectStartAtRoutes from "./modules/timeline/start-at.routes";
import mfaRoutes from "./modules/auth/mfa.routes";
import weeklyRoutes from "./modules/weekly/weekly.routes";
import fiscalRoutes from "./modules/fiscal/fiscal.routes";
import fiscalImportRoutes from "./modules/fiscal/fiscal-import.routes";
import financeRecurringRoutes from "./modules/finance/recurring.routes";
import promobRoutes from "./modules/promob/promob.routes";
import workspaceRoutes from "./modules/workspace/workspace.routes";
import purchasesRoutes from "./modules/purchases/purchases.routes";
import productionStepsRoutes from "./modules/production/steps.routes";
import pieceRouteRoutes from "./modules/production/piece-route.routes";
import productionFrontsRoutes from "./modules/production/fronts.routes";
import productionRoomsRoutes from "./modules/production/rooms.routes";
import filesRoutes from "./modules/files/files.routes";
import aftersalesRoutes from "./modules/aftersales/aftersales.routes";
import inspectionRoomsRoutes from "./modules/aftersales/inspection-rooms.routes";
import productivityRoutes from "./modules/productivity/productivity.routes";
import assistanceRoutes from "./modules/assistance/assistance.routes";
import publicConfirmRoutes from "./modules/assistance/public-confirm.routes";
import publicLeadRoutes from "./modules/commercial/public-lead.routes";
import assistanceItemsRoutes from "./modules/assistance/assistance-items.routes";
import { publicWorkOrderRoutes, workOrderRoutes } from "./modules/contractors/workorder.routes";
import cronRoutes from "./modules/cron/cron.routes";
import storeRoutes from "./modules/store/store.routes";
import partsRoutes from "./modules/parts/parts.routes";
import timelineRoutes from "./modules/timeline/timeline.routes";
import goalsRoutes from "./modules/commercial/goals.routes";
import clientsCentralRoutes from "./modules/commercial/clients-central.routes";
import commissionsRoutes from "./modules/commercial/commissions.routes";
import quoteRoutes from "./modules/commercial/quote.routes";
import referrerRoutes from "./modules/commercial/referrers.routes";
import remindersRoutes from "./modules/commercial/reminders.routes";
import teamsRoutes from "./modules/commercial/teams.routes";
import myDayRoutes from "./modules/commercial/my-day.routes";
import portalFinanceRoutes from "./modules/portal/portal-finance.routes";
import { portalChatClientRouter, portalChatStaffRouter } from "./modules/portal/portal-chat.routes";
import agendaResponseRoutes from "./modules/agenda/response.routes";
import fieldworkRoutes from "./modules/fieldwork/fieldwork.routes";
import chatRoutes from "./modules/chat/chat.routes";
import installationRoutes from "./modules/contractors/installation.routes";
import meContractorRoutes from "./modules/contractors/me-contractor.routes";
import { toolsManageRouter, toolsSelfRouter } from "./modules/contractors/contractor-tools.routes";
import automationsRoutes from "./modules/automations/automations.routes";
import integrationsRoutes from "./modules/integrations/integrations.routes";
import { errorHandler, notFound, setErrorReporter } from "./middlewares/errorHandler";
import { healthCheck, reportClientError, reportServerError } from "./lib/monitoring";
import { rateLimit } from "./utils/rate-limit";

export function createApp() {
  const app = express();

  // Atrás da Vercel o IP real vem no X-Forwarded-For. Sem isto, `req.ip` é o do
  // proxy e o limite de tentativas contaria o mundo inteiro na mesma chave.
  // Um salto só: confiar em toda a cadeia deixaria o cliente forjar o próprio IP.
  app.set("trust proxy", 1);

  // Cabeçalhos de segurança. A CSP fica de fora: a API serve JSON e os uploads,
  // e o frontend é outro deploy — ligá-la aqui daria falsa sensação sem proteger
  // a página que realmente executa script.
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } }));

  app.use(
    cors({
      // domínio oficial fixo aqui também: se FRONTEND_URLS ficar desatualizado, o site não perde a API
      origin: [...env.frontendUrls, "https://mobieerprojetos.com.br", "https://www.mobieerprojetos.com.br", "https://mobieer.vercel.app", "https://mobieer.com.br", "https://www.mobieer.com.br", "https://mobieer-landing.contato-joaopedroprogram.workers.dev", /^http:\/\/localhost:\d+$/],
      credentials: true,
    })
  );
  app.use(
    express.json({ limit: "5mb" })
  );
  app.use(express.urlencoded({ extended: true }));

  app.get("/health", (_req, res) => res.json({ success: true, message: "MOBIEER API OK" }));
  // saúde de verdade (API + banco), para monitor de disponibilidade: 200 ou 503
  app.get("/api/health", async (_req, res) => {
    const h = await healthCheck();
    res.status(h.ok ? 200 : 503).json({ success: h.ok, ...h });
  });
  // erro que aconteceu no navegador (tela quebrada): vira aviso para quem administra
  app.post("/api/monitoring/client-error", rateLimit({ name: "client-error", windowMs: 60 * 60_000, max: 30 }), async (req, res) => {
    const b = (req.body ?? {}) as { message?: unknown; path?: unknown };
    if (typeof b.message === "string" && b.message.trim()) await reportClientError({ message: b.message.slice(0, 500), path: typeof b.path === "string" ? b.path.slice(0, 200) : "/" });
    res.status(204).end();
  });

  const uploadsDir = process.env.VERCEL ? path.join("/tmp", "uploads") : path.resolve(process.cwd(), "uploads");
  app.use("/uploads", express.static(uploadsDir));

  app.use("/api/auth", mfaRoutes);
  app.use("/api/auth", authRoutes);
  app.use("/api/users", usersRoutes);
  app.use("/api/products", productsRoutes);
  app.use("/api/categories", categoriesRoutes);
  app.use("/api/suppliers", suppliersRoutes);
  app.use("/api/warehouses", warehousesRoutes);
  app.use("/api/stock", stockRoutes);
  app.use("/api/stock-operations", stockOperationsRoutes);
  app.use("/api/inventory", inventoryRoutes);
  app.use("/api/requisitions", requisitionsRoutes);
  app.use("/api/activities", activitiesRoutes);
  app.use("/api/agenda", agendaResponseRoutes);
  app.use("/api/agenda", agendaRoutes);
  app.use("/api/reports", reportsRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/notifications", notificationsRoutes);
  app.use("/api/audit", auditRoutes);
  app.use("/api/search", searchRoutes);
  app.use("/api/settings", settingsRoutes);
  app.use("/api/organization", organizationRoutes);
  app.use("/api/business", businessRoutes);
  app.use("/api/business", assistanceItemsRoutes);
  app.use("/api/documents", documentsRoutes);
  app.use("/api/portal/finance", portalFinanceRoutes);
  app.use("/api/portal/chat", portalChatClientRouter);
  app.use("/api/portal-chat", portalChatStaffRouter);
  app.use("/api/portal", portalRoutes);
  app.use("/api/hr", hrRoutes);
  // antes das rotas do montador: "/attendance" não pode cair em "/:id"
  app.use("/api/contractors", toolsManageRouter);
  app.use("/api/contractors", contractorAttendanceRoutes);
  app.use("/api/contractors", contractorsRoutes);
  app.use("/api/assistance", assistanceRoutes);
  app.use("/api/public/os", publicWorkOrderRoutes);
  app.use("/api/public", publicConfirmRoutes);
  app.use("/api/public", publicLeadRoutes);
  app.use("/api/cron", cronRoutes);
  app.use("/api/automations", automationsRoutes);
  app.use("/api/store", storeRoutes);
  app.use("/api/chat", chatRoutes);
  app.use("/api/ai", assistantRoutes);
  app.use("/api/parts", partsRoutes);
  app.use("/api/fieldwork", fieldworkRoutes);
  app.use("/api/projects/:projectId", projectStartAtRoutes);
  app.use("/api/projects/:projectId", timelineRoutes);
  app.use("/api/installations", installationRoutes);
  app.use("/api/me/contractor", toolsSelfRouter);
  app.use("/api/me/contractor", meContractorRoutes);
  app.use("/api/integrations", integrationsRoutes);
  app.use("/api/finance", financeExtrasRoutes);
  app.use("/api/finance", financeOpenBalancesRoutes);
  app.use("/api/finance", financePlannerRoutes);
  app.use("/api/finance", purchaseReceiptRoutes);
  app.use("/api/cep", cepRoutes);
  app.use("/api/overview", overviewRoutes);
  app.use("/api/finance", financeRoutes);
  app.use("/api/templates", templatesRoutes);
  app.use("/api/commercial/goals", goalsRoutes);
  app.use("/api/commercial/clients", clientsCentralRoutes);
  app.use("/api/commercial/commissions", commissionsRoutes);
  app.use("/api/commercial/reminders", remindersRoutes);
  app.use("/api/commercial/quotes", quoteRoutes);
  app.use("/api/referrers", referrerRoutes);
  app.use("/api/commercial", teamsRoutes);
  app.use("/api/commercial", myDayRoutes);
  app.use("/api/commercial", commercialRoutes);
  app.use("/api/briefing", briefingRoutes);
  app.use("/api/appliances", appliancesRoutes);
  // antes das rotas da medição: "/drawings" não pode cair em "/:id"
  app.use("/api/measurements", measurementDrawingsRoutes);
  app.use("/api/measurements", measurementsRoutes);
  app.use("/api/tech-approval", techProjectRoutes);
  app.use("/api/production", productionRoutes);
  app.use("/api/production", shopFloorRoutes);
  app.use("/api/production", productionLabelRoutes);
  app.use("/api/production", installationScheduleRoutes);
  app.use("/api/production", materialsListRoutes);
  app.use("/api/production", techFolderRoutes);
  app.use("/api/production", deliveryTermRoutes);
  app.use("/api/production", weekPlanRoutes);
  app.use("/api/production", renderRoutes);
  app.use("/api/weekly", weeklyRoutes);
  app.use("/api/production", productionStepsRoutes);
  app.use("/api/production", pieceRouteRoutes);
  app.use("/api/production", productionFrontsRoutes);
  app.use("/api/production", productionRoomsRoutes);
  app.use("/api/production", productionFilesRoutes);
  app.use("/api/production", descriptiveRoutes);
  app.use("/api/production", productionReworkRoutes);
  app.use("/api/fiscal/import", fiscalImportRoutes);
  app.use("/api/fiscal", fiscalRoutes);
  app.use("/api/promob", promobRoutes);
  app.use("/api/workspace", workspaceRoutes);
  app.use("/api/purchases", purchasesRoutes);
  app.use("/api/files", filesRoutes);
  app.use("/api/aftersales", aftersalesRoutes);
  app.use("/api/aftersales", inspectionRoomsRoutes);
  app.use("/api/productivity", productivityRoutes);
  app.use("/api/work-orders", workOrderRoutes);
  app.use("/api/finance", financeRecurringRoutes);

  const frontendDist = path.resolve(__dirname, "../../frontend/dist");
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api")) return next();
      res.sendFile(path.join(frontendDist, "index.html"));
    });
  }

  app.use(notFound);
  // erro 500 vira aviso no sino de quem administra
  setErrorReporter(reportServerError);
  app.use(errorHandler);

  return app;
}
