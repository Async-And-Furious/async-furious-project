import { Module } from '@nestjs/common';
import { OrdemServicoController } from './presentation/controllers/ordem-servico.controller';
import { OrdemServicoRepository } from './infrastructure/repositories/ordem-servico.repository';
import { OsPecaRepository } from './infrastructure/repositories/os-peca.repository';
import { OsServicoRepository } from './infrastructure/repositories/os-servico.repository';
import { EmissorEventos } from '../../shared/infrastructure/emissor-eventos/emissor-eventos.service';
import { ClienteRepository } from '../cadastro/infrastructure/repositories/cliente.repository';
import { VeiculoRepository } from '../cadastro/infrastructure/repositories/veiculo.repository';
import { ServicoRepository } from '../cadastro/infrastructure/repositories/servico.repository';
import { PecaInsumoRepository } from '../pecas-insumos/infrastructure/repositories/peca-insumo.repository';
import { ReservaEstoqueRepository } from '../pecas-insumos/infrastructure/repositories/reserva-estoque.repository';
import {
  EMISSOR_EVENTOS,
  IEmissorEventos,
} from '../../shared/domain/interfaces/emissor-eventos.interface';
import { OrdemServicoBacklogAdapter } from './infrastructure/adapters/ordem-servico-backlog.adapter';
import { ORDEM_SERVICO_BACKLOG_PORT } from '../../shared/domain/interfaces/ordem-servico-backlog.port';
import {
  RESERVA_ESTOQUE_PORT,
  type IReservaEstoquePort,
} from '../../shared/domain/interfaces/reserva-estoque.port';
import {
  CriarOrdemServicoUseCase,
  ListarServicosInsumosNaOsUseCase,
  AtualizarOrdemServicoUseCase,
  AprovarServicoPrestadoUseCase,
  RegistrarEntregaVeiculoUseCase,
  ConsultarStatusOrdemServicoUseCase,
  ListarOrdensServicoUseCase,
  DetalharOrdemServicoUseCase,
  DeletarOrdemServicoUseCase,
} from './application/use-cases/ordem-servico.use-cases';
import { UpdateServiceOrderStatusUseCase } from './application/use-cases/update-service-order-status.use-case';
import { StatusTransitionService } from './domain/services/status-transition.service';
import { OsReadModelProjector } from './infrastructure/read-model/os-read-model.projector';
import { OsReadModelQuery } from './infrastructure/read-model/os-read-model.query';
import {
  IOsReadModelQuery,
  OS_READ_MODEL_PROJECTOR,
  OS_READ_MODEL_QUERY,
} from './domain/interfaces/os-read-model.interface';
import { OS_STATUS_TRANSITION_LOGGER } from './application/logging/log-os-status-transition';
import { OsStatusTransitionPinoLogger } from './infrastructure/logging/os-status-transition-pino-logger';
import { StatusHistoryRepository } from './infrastructure/repositories/status-history.repository';
import { ServiceOrderStatusWebhookController } from './presentation/controllers/service-order-status-webhook.controller';
import { ConsultarTempoMedioExecucaoUseCase } from './application/use-cases/tempo-medio-execucao.use-case';
// Event handlers
import { AtualizarStatusRecebidaHandler } from './application/event-handlers/atualizar-status-recebida.handler';
import { AtualizarStatusEmDiagnosticoHandler } from './application/event-handlers/atualizar-status-em-diagnostico.handler';
import { NotificarClienteDiagnosticoHandler } from './application/event-handlers/notificar-cliente-diagnostico.handler';
import { AtualizarStatusAguardandoAprovacaoHandler } from './application/event-handlers/atualizar-status-aguardando-aprovacao.handler';
import { VerificarNecessidadePecasHandler } from './application/event-handlers/verificar-necessidade-pecas.handler';
import { AtualizarStatusExecucaoIniciadaHandler } from './application/event-handlers/atualizar-status-execucao-iniciada.handler';
import { AtualizarStatusEmExecucaoHandler } from './application/event-handlers/atualizar-status-em-execucao.handler';
import { IniciarMonitoramentoTempoHandler } from './application/event-handlers/iniciar-monitoramento-tempo.handler';
import { AtualizarStatusFinalizadaHandler } from './application/event-handlers/atualizar-status-finalizada.handler';
import { FinalizarMonitoramentoTempoHandler } from './application/event-handlers/finalizar-monitoramento-tempo.handler';
import { NotificarClienteConclusaoHandler } from './application/event-handlers/notificar-cliente-conclusao.handler';
import { AtualizarStatusEncerradaSemExecucaoHandler } from './application/event-handlers/atualizar-status-encerrada-sem-execucao.handler';
import { AtualizarStatusAguardandoPecasHandler } from './application/event-handlers/atualizar-status-aguardando-pecas.handler';
import { RegistrarPagamentoConfirmadoHandler } from './application/event-handlers/registrar-pagamento-confirmado.handler';
import { PonteEventosIntegracaoListener } from './infrastructure/messaging/ponte-eventos-integracao.listener';
import { KafkaConsumidorSaga } from './infrastructure/messaging/kafka-consumidor-saga';
import {
  despachantesBilling,
  despachantesCompensacao,
  despachantesExecucao,
} from './infrastructure/messaging/despachantes-saga';
import {
  PUBLICADOR_INTEGRACAO,
  IPublicadorIntegracao,
} from '../../shared/domain/interfaces/publicador-integracao.interface';
import { NotificacaoClienteStub } from './infrastructure/gateways/notificacao-cliente.stub';
import { NOTIFICACAO_CLIENTE_GATEWAY } from './application/ports/notificacao-cliente.gateway';
import type { INotificacaoClienteGateway } from './application/ports/notificacao-cliente.gateway';
import { CadastroModule } from '../cadastro/cadastro.module';

@Module({
  imports: [CadastroModule],
  controllers: [OrdemServicoController, ServiceOrderStatusWebhookController],
  providers: [
    // Read model (ADR-0019): write-through pelos repositories, leituras pela query
    { provide: OS_READ_MODEL_PROJECTOR, useClass: OsReadModelProjector },
    { provide: OS_READ_MODEL_QUERY, useClass: OsReadModelQuery },
    {
      provide: OS_STATUS_TRANSITION_LOGGER,
      useFactory: () => new OsStatusTransitionPinoLogger(),
    },
    OrdemServicoRepository,
    OsPecaRepository,
    StatusTransitionService,
    OsServicoRepository,
    StatusHistoryRepository,
    PecaInsumoRepository,
    // Devolução de peças na compensação da saga (#338)
    { provide: RESERVA_ESTOQUE_PORT, useClass: ReservaEstoqueRepository },
    EmissorEventos,
    { provide: EMISSOR_EVENTOS, useClass: EmissorEventos },
    {
      provide: PonteEventosIntegracaoListener,
      useFactory: (publicador: IPublicadorIntegracao) =>
        new PonteEventosIntegracaoListener(publicador),
      inject: [PUBLICADOR_INTEGRACAO],
    },
    {
      provide: KafkaConsumidorSaga,
      useFactory: (
        emDiagnostico: AtualizarStatusEmDiagnosticoHandler,
        execucaoIniciada: AtualizarStatusExecucaoIniciadaHandler,
        finalizada: AtualizarStatusFinalizadaHandler,
        aguardandoAprovacao: AtualizarStatusAguardandoAprovacaoHandler,
        verificarNecessidadePecas: VerificarNecessidadePecasHandler,
        encerradaSemExecucao: AtualizarStatusEncerradaSemExecucaoHandler,
        pagamentoConfirmado: RegistrarPagamentoConfirmadoHandler,
        publicador: IPublicadorIntegracao
      ) =>
        new KafkaConsumidorSaga(
          {
            ...despachantesExecucao({ emDiagnostico, execucaoIniciada, finalizada }),
            ...despachantesBilling({
              aguardandoAprovacao,
              verificarNecessidadePecas,
              encerradaSemExecucao,
              pagamentoConfirmado,
            }),
            ...despachantesCompensacao({ encerradaSemExecucao }),
          },
          publicador
        ),
      inject: [
        AtualizarStatusEmDiagnosticoHandler,
        AtualizarStatusExecucaoIniciadaHandler,
        AtualizarStatusFinalizadaHandler,
        AtualizarStatusAguardandoAprovacaoHandler,
        VerificarNecessidadePecasHandler,
        AtualizarStatusEncerradaSemExecucaoHandler,
        RegistrarPagamentoConfirmadoHandler,
        PUBLICADOR_INTEGRACAO,
      ],
    },
    { provide: NOTIFICACAO_CLIENTE_GATEWAY, useClass: NotificacaoClienteStub },

    // Event handlers (registered as NestJS providers — @OnEvent listeners)
    {
      provide: AtualizarStatusRecebidaHandler,
      useFactory: (osRepo: OrdemServicoRepository, transicaoSvc: StatusTransitionService) =>
        new AtualizarStatusRecebidaHandler(osRepo, transicaoSvc),
      inject: [OrdemServicoRepository, StatusTransitionService],
    },
    {
      provide: AtualizarStatusEmDiagnosticoHandler,
      useFactory: (
        osRepo: OrdemServicoRepository,
        barramento: IEmissorEventos,
        transicaoSvc: StatusTransitionService
      ) => new AtualizarStatusEmDiagnosticoHandler(osRepo, barramento, transicaoSvc),
      inject: [OrdemServicoRepository, EMISSOR_EVENTOS, StatusTransitionService],
    },
    {
      provide: NotificarClienteDiagnosticoHandler,
      useFactory: (gateway: INotificacaoClienteGateway) =>
        new NotificarClienteDiagnosticoHandler(gateway),
      inject: [NOTIFICACAO_CLIENTE_GATEWAY],
    },
    {
      provide: AtualizarStatusAguardandoAprovacaoHandler,
      useFactory: (osRepo: OrdemServicoRepository, transicaoSvc: StatusTransitionService) =>
        new AtualizarStatusAguardandoAprovacaoHandler(osRepo, transicaoSvc),
      inject: [OrdemServicoRepository, StatusTransitionService],
    },
    {
      provide: AtualizarStatusAguardandoPecasHandler,
      useFactory: (
        osRepo: OrdemServicoRepository,
        barramento: IEmissorEventos,
        transicaoSvc: StatusTransitionService
      ) => new AtualizarStatusAguardandoPecasHandler(osRepo, barramento, transicaoSvc),
      inject: [OrdemServicoRepository, EMISSOR_EVENTOS, StatusTransitionService],
    },
    {
      provide: VerificarNecessidadePecasHandler,
      useFactory: (
        osRepo: OrdemServicoRepository,
        historicoRepo: StatusHistoryRepository,
        barramento: IEmissorEventos
      ) => new VerificarNecessidadePecasHandler(osRepo, historicoRepo, barramento),
      inject: [OrdemServicoRepository, StatusHistoryRepository, EMISSOR_EVENTOS],
    },
    {
      provide: AtualizarStatusEmExecucaoHandler,
      useFactory: (
        osRepo: OrdemServicoRepository,
        barramento: IEmissorEventos,
        transicaoSvc: StatusTransitionService
      ) => new AtualizarStatusEmExecucaoHandler(osRepo, barramento, transicaoSvc),
      inject: [OrdemServicoRepository, EMISSOR_EVENTOS, StatusTransitionService],
    },
    {
      provide: AtualizarStatusExecucaoIniciadaHandler,
      useFactory: (
        osRepo: OrdemServicoRepository,
        barramento: IEmissorEventos,
        transicaoSvc: StatusTransitionService
      ) => new AtualizarStatusExecucaoIniciadaHandler(osRepo, barramento, transicaoSvc),
      inject: [OrdemServicoRepository, EMISSOR_EVENTOS, StatusTransitionService],
    },
    {
      provide: IniciarMonitoramentoTempoHandler,
      useFactory: (osRepo: OrdemServicoRepository) => new IniciarMonitoramentoTempoHandler(osRepo),
      inject: [OrdemServicoRepository],
    },
    {
      provide: AtualizarStatusFinalizadaHandler,
      useFactory: (
        osRepo: OrdemServicoRepository,
        historyRepo: StatusHistoryRepository,
        barramento: IEmissorEventos,
        transicaoSvc: StatusTransitionService,
        transitionLogger: OsStatusTransitionPinoLogger
      ) =>
        new AtualizarStatusFinalizadaHandler(
          osRepo,
          historyRepo,
          barramento,
          transicaoSvc,
          transitionLogger
        ),
      inject: [
        OrdemServicoRepository,
        StatusHistoryRepository,
        EMISSOR_EVENTOS,
        StatusTransitionService,
        OS_STATUS_TRANSITION_LOGGER,
      ],
    },
    {
      provide: FinalizarMonitoramentoTempoHandler,
      useFactory: (osRepo: OrdemServicoRepository) =>
        new FinalizarMonitoramentoTempoHandler(osRepo),
      inject: [OrdemServicoRepository],
    },
    {
      provide: NotificarClienteConclusaoHandler,
      useFactory: (gateway: INotificacaoClienteGateway, barramento: IEmissorEventos) =>
        new NotificarClienteConclusaoHandler(gateway, barramento),
      inject: [NOTIFICACAO_CLIENTE_GATEWAY, EMISSOR_EVENTOS],
    },
    {
      provide: AtualizarStatusEncerradaSemExecucaoHandler,
      useFactory: (
        osRepo: OrdemServicoRepository,
        barramento: IEmissorEventos,
        historicoRepo: StatusHistoryRepository,
        transicaoSvc: StatusTransitionService,
        transitionLogger: OsStatusTransitionPinoLogger,
        reservaEstoque: IReservaEstoquePort
      ) =>
        new AtualizarStatusEncerradaSemExecucaoHandler(
          osRepo,
          barramento,
          historicoRepo,
          transicaoSvc,
          transitionLogger,
          reservaEstoque
        ),
      inject: [
        OrdemServicoRepository,
        EMISSOR_EVENTOS,
        StatusHistoryRepository,
        StatusTransitionService,
        OS_STATUS_TRANSITION_LOGGER,
        RESERVA_ESTOQUE_PORT,
      ],
    },
    {
      provide: RegistrarPagamentoConfirmadoHandler,
      useFactory: (osRepo: OrdemServicoRepository, historicoRepo: StatusHistoryRepository) =>
        new RegistrarPagamentoConfirmadoHandler(osRepo, historicoRepo),
      inject: [OrdemServicoRepository, StatusHistoryRepository],
    },

    // Use Cases
    {
      provide: CriarOrdemServicoUseCase,
      useFactory: (
        ...deps: [
          OrdemServicoRepository,
          ClienteRepository,
          VeiculoRepository,
          ServicoRepository,
          PecaInsumoRepository,
          OsServicoRepository,
          OsPecaRepository,
          EmissorEventos,
        ]
      ) => new CriarOrdemServicoUseCase(...deps),
      inject: [
        OrdemServicoRepository,
        ClienteRepository,
        VeiculoRepository,
        ServicoRepository,
        PecaInsumoRepository,
        OsServicoRepository,
        OsPecaRepository,
        EmissorEventos,
      ],
    },
    {
      provide: ListarServicosInsumosNaOsUseCase,
      useFactory: (
        osRepo: OrdemServicoRepository,
        osServicoRepo: OsServicoRepository,
        osPecaRepo: OsPecaRepository,
        servicoRepo: ServicoRepository,
        pecaInsumoRepo: PecaInsumoRepository,
        barramento: IEmissorEventos
      ) =>
        new ListarServicosInsumosNaOsUseCase(
          osRepo,
          osServicoRepo,
          osPecaRepo,
          servicoRepo,
          pecaInsumoRepo,
          barramento
        ),
      inject: [
        OrdemServicoRepository,
        OsServicoRepository,
        OsPecaRepository,
        ServicoRepository,
        PecaInsumoRepository,
        EMISSOR_EVENTOS,
      ],
    },
    {
      provide: AtualizarOrdemServicoUseCase,
      useFactory: (osRepo: OrdemServicoRepository) => new AtualizarOrdemServicoUseCase(osRepo),
      inject: [OrdemServicoRepository],
    },
    {
      provide: AprovarServicoPrestadoUseCase,
      useFactory: (osRepo: OrdemServicoRepository, barramento: IEmissorEventos) =>
        new AprovarServicoPrestadoUseCase(osRepo, barramento),
      inject: [OrdemServicoRepository, EMISSOR_EVENTOS],
    },
    {
      provide: RegistrarEntregaVeiculoUseCase,
      useFactory: (
        osRepo: OrdemServicoRepository,
        atualizarStatus: UpdateServiceOrderStatusUseCase
      ) => new RegistrarEntregaVeiculoUseCase(osRepo, atualizarStatus),
      inject: [OrdemServicoRepository, UpdateServiceOrderStatusUseCase],
    },
    {
      provide: ConsultarStatusOrdemServicoUseCase,
      useFactory: (readModel: IOsReadModelQuery) =>
        new ConsultarStatusOrdemServicoUseCase(readModel),
      inject: [OS_READ_MODEL_QUERY],
    },
    {
      provide: ListarOrdensServicoUseCase,
      useFactory: (readModel: IOsReadModelQuery) => new ListarOrdensServicoUseCase(readModel),
      inject: [OS_READ_MODEL_QUERY],
    },
    {
      provide: DetalharOrdemServicoUseCase,
      useFactory: (readModel: IOsReadModelQuery) => new DetalharOrdemServicoUseCase(readModel),
      inject: [OS_READ_MODEL_QUERY],
    },
    {
      provide: DeletarOrdemServicoUseCase,
      useFactory: (osRepo: OrdemServicoRepository) => new DeletarOrdemServicoUseCase(osRepo),
      inject: [OrdemServicoRepository],
    },
    {
      provide: ConsultarTempoMedioExecucaoUseCase,
      useFactory: (osRepo: OrdemServicoRepository) =>
        new ConsultarTempoMedioExecucaoUseCase(osRepo),
      inject: [OrdemServicoRepository],
    },
    {
      provide: UpdateServiceOrderStatusUseCase,
      useFactory: (
        osRepo: OrdemServicoRepository,
        barramento: IEmissorEventos,
        transitionSvc: StatusTransitionService,
        transitionLogger: OsStatusTransitionPinoLogger
      ) => new UpdateServiceOrderStatusUseCase(osRepo, barramento, transitionSvc, transitionLogger),
      inject: [
        OrdemServicoRepository,
        EMISSOR_EVENTOS,
        StatusTransitionService,
        OS_STATUS_TRANSITION_LOGGER,
      ],
    },

    // ACL Adapter for pecas-insumos
    {
      provide: ORDEM_SERVICO_BACKLOG_PORT,
      useClass: OrdemServicoBacklogAdapter,
    },
  ],
  exports: [OrdemServicoRepository, ORDEM_SERVICO_BACKLOG_PORT, OsServicoRepository],
})
export class OrdemServicoModule {}
