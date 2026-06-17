import './styles.css';
import { GameState, HexCoord, HexType, LevelRecord, LevelRecords } from './types';
import { HexGridRenderer } from './hexGrid';
import { createGame, getGame, extendMycelium, undoMove, resetGame, findPath } from './api';
import { coordKey, findPathAStar, PixelCoord } from './hexUtils';

type MessageType = 'info' | 'success' | 'error';

interface GameUI {
  hexContainer: HTMLElement;
  panelContainer: HTMLElement;
}

const STORAGE_KEY = 'fungi_level_records';

interface WinResult {
  steps: number;
  optimal: number;
  stars: number;
  usedTime: number;
  clearTime: number;
  isNewBestSteps: boolean;
  isNewBestTime: boolean;
  isNewBestStars: boolean;
}

export class FungiGame {
  private ui: GameUI;
  private gameState: GameState | null = null;
  private hexGrid: HexGridRenderer;
  private selectedLevel = 1;
  private message: { text: string; type: MessageType } | null = null;
  private tooltipEl: HTMLElement | null = null;
  private messageTimeout: any = null;
  private isProcessing = false;
  private previewPathCoord: HexCoord | null = null;
  private gameStartTime: number = 0;
  private levelRecords: LevelRecords = {};
  private currentGameRecordSaved: boolean = false;
  private currentWinResult: WinResult | null = null;

  constructor() {
    const hexContainer = document.getElementById('hex-container')!;
    const panelContainer = document.getElementById('panel-container')!;

    this.ui = { hexContainer, panelContainer };

    this.hexGrid = new HexGridRenderer({
      container: hexContainer,
      size: 38,
      onCellClick: (coord) => this.handleCellClick(coord),
      onCellHover: (coord, pixel) => this.handleCellHover(coord, pixel),
    });

    this.loadLevelRecords();
    this.initUI();
  }

  private isValidLevelRecord(record: any): record is LevelRecord {
    if (!record || typeof record !== 'object') return false;
    const { bestSteps, bestTime, bestStars, lastClearTime } = record;
    return (
      typeof bestSteps === 'number' && Number.isFinite(bestSteps) && bestSteps > 0 &&
      typeof bestTime === 'number' && Number.isFinite(bestTime) && bestTime >= 0 &&
      typeof bestStars === 'number' && Number.isFinite(bestStars) && bestStars >= 1 && bestStars <= 3 &&
      typeof lastClearTime === 'number' && Number.isFinite(lastClearTime) && lastClearTime > 0
    );
  }

  private loadLevelRecords(): void {
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (data) {
        const parsed = JSON.parse(data);
        this.levelRecords = {};
        if (parsed && typeof parsed === 'object') {
          for (const key of Object.keys(parsed)) {
            const levelNum = Number(key);
            if (levelNum >= 1 && levelNum <= 5 && this.isValidLevelRecord(parsed[key])) {
              this.levelRecords[levelNum] = parsed[key];
            }
          }
        }
      }
    } catch (e) {
      this.levelRecords = {};
    }
  }

  private saveLevelRecords(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.levelRecords));
    } catch (e) {
      console.warn('Failed to save level records:', e);
    }
  }

  private clearLevelRecords(): void {
    this.levelRecords = {};
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      console.warn('Failed to clear level records:', e);
    }
  }

  private resetGameSessionState(): void {
    this.gameStartTime = Date.now();
    this.currentGameRecordSaved = false;
    this.currentWinResult = null;
    const existingModal = document.querySelector('.win-modal');
    if (existingModal) {
      document.body.removeChild(existingModal);
    }
  }

  private trySaveWinRecord(): WinResult | null {
    if (this.currentGameRecordSaved || !this.gameState || this.gameState.status !== 'won') {
      return this.currentWinResult;
    }

    const steps = this.gameState.steps;
    const optimal = this.gameState.optimalSteps;
    const ratio = steps / optimal;
    const clearTime = Date.now();
    const usedTime = this.gameStartTime > 0 ? clearTime - this.gameStartTime : 0;

    let stars = 3;
    if (ratio > 1.5) {
      stars = 1;
    } else if (ratio > 1.2) {
      stars = 2;
    }

    const level = this.selectedLevel;
    const existingRecord = this.levelRecords[level];
    const validExisting = this.isValidLevelRecord(existingRecord);

    const isNewBestSteps = !validExisting || steps < existingRecord!.bestSteps;
    const isNewBestTime = !validExisting || usedTime < existingRecord!.bestTime;
    const isNewBestStars = !validExisting || stars > existingRecord!.bestStars;

    const newRecord: LevelRecord = {
      bestSteps: validExisting ? Math.min(existingRecord!.bestSteps, steps) : steps,
      bestTime: validExisting ? Math.min(existingRecord!.bestTime, usedTime) : usedTime,
      bestStars: validExisting ? Math.max(existingRecord!.bestStars, stars) : stars,
      lastClearTime: clearTime,
    };
    this.levelRecords[level] = newRecord;
    this.saveLevelRecords();

    const result: WinResult = {
      steps,
      optimal,
      stars,
      usedTime,
      clearTime,
      isNewBestSteps,
      isNewBestTime,
      isNewBestStars,
    };

    this.currentWinResult = result;
    this.currentGameRecordSaved = true;
    return result;
  }

  private formatTime(ms: number): string {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes > 0) {
      return `${minutes}分${seconds}秒`;
    }
    return `${seconds}秒`;
  }

  private formatDate(timestamp: number): string {
    const date = new Date(timestamp);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  }

  private initUI(): void {
    this.renderPanel();
    this.startNewGame(this.selectedLevel);
  }

  private renderPanel(): void {
    this.ui.panelContainer.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'app-header';
    header.innerHTML = `
      <h1>🍄 真菌网络扩增</h1>
      <div class="subtitle">用最少步数连接所有腐木营养源</div>
    `;
    document.getElementById('app-header')!.innerHTML = '';
    document.getElementById('app-header')!.appendChild(header);

    const levelSection = this.createLevelSection();
    this.ui.panelContainer.appendChild(levelSection);

    if (this.message) {
      const msgBox = document.createElement('div');
      msgBox.className = `message-box message-${this.message.type}`;
      msgBox.textContent = this.message.text;
      this.ui.panelContainer.appendChild(msgBox);
    }

    if (this.gameState) {
      const statsSection = this.createStatsSection();
      this.ui.panelContainer.appendChild(statsSection);

      const controlsSection = this.createControlsSection();
      this.ui.panelContainer.appendChild(controlsSection);
    }

    const recordsSection = this.createRecordsSection();
    this.ui.panelContainer.appendChild(recordsSection);

    if (this.gameState) {
      const legendSection = this.createLegendSection();
      this.ui.panelContainer.appendChild(legendSection);
    }

    if (this.gameState?.status === 'won') {
      this.showWinModal();
    }
  }

  private createLevelSection(): HTMLElement {
    const section = document.createElement('div');
    section.innerHTML = `<div class="section-title">选择关卡</div>`;

    const levelSelector = document.createElement('div');
    levelSelector.className = 'level-selector';

    for (let i = 1; i <= 5; i++) {
      const btn = document.createElement('button');
      btn.className = `level-btn${i === this.selectedLevel ? ' active' : ''}`;
      btn.textContent = String(i);
      btn.onclick = () => {
        this.selectedLevel = i;
        this.startNewGame(i);
      };
      levelSelector.appendChild(btn);
    }

    section.appendChild(levelSelector);
    return section;
  }

  private createStatsSection(): HTMLElement {
    const section = document.createElement('div');

    section.innerHTML = `<div class="section-title">游戏进度</div>`;

    const grid = document.createElement('div');
    grid.className = 'stats-grid';

    const progress = this.gameState!.nutrients.length > 0
      ? (this.gameState!.connectedNutrients.length / this.gameState!.nutrients.length) * 100
      : 0;

    const stepsRatio = this.gameState!.steps / Math.max(1, this.gameState!.optimalSteps);
    let stepsClass = '';
    if (stepsRatio <= 1.2) stepsClass = '';
    else if (stepsRatio <= 1.5) stepsClass = 'warning';
    else stepsClass = 'danger';

    grid.innerHTML = `
      <div class="stat-card">
        <div class="stat-label">当前步数</div>
        <div class="stat-value ${stepsClass}">${this.gameState!.steps}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">最优步数</div>
        <div class="stat-value info">${this.gameState!.optimalSteps}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">营养源</div>
        <div class="stat-value">${this.gameState!.connectedNutrients.length}/${this.gameState!.nutrients.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">关卡</div>
        <div class="stat-value info">${this.gameState!.level}</div>
      </div>
    `;

    section.appendChild(grid);

    const progressWrap = document.createElement('div');
    progressWrap.style.marginBottom = '24px';
    progressWrap.innerHTML = `
      <div style="display: flex; justify-content: space-between; font-size: 12px; color: #8a8a9a; margin-bottom: 4px;">
      <span>连接进度</span>
      <span>${Math.round(progress)}%</span>
    </div>
    <div class="progress-bar">
      <div class="progress-fill" style="width: ${progress}%"></div>
    </div>
    `;
    section.appendChild(progressWrap);

    return section;
  }

  private createControlsSection(): HTMLElement {
    const section = document.createElement('div');
    section.innerHTML = `<div class="section-title">操作</div>`;

    const controls = document.createElement('div');
    controls.className = 'controls';

    const undoBtn = document.createElement('button');
    undoBtn.className = 'btn btn-secondary';
    undoBtn.innerHTML = '↩️ 撤销上一步';
    undoBtn.disabled = this.gameState!.myceliumCells.length <= 1 || this.isProcessing;
    undoBtn.onclick = () => this.handleUndo();
    controls.appendChild(undoBtn);

    const resetBtn = document.createElement('button');
    resetBtn.className = 'btn btn-secondary';
    resetBtn.innerHTML = '🔄 重置关卡';
    resetBtn.disabled = this.isProcessing;
    resetBtn.onclick = () => this.handleReset();
    controls.appendChild(resetBtn);

    const newGameBtn = document.createElement('button');
    newGameBtn.className = 'btn btn-primary';
    newGameBtn.innerHTML = '🎮 新游戏';
    newGameBtn.onclick = () => this.startNewGame(this.selectedLevel);
    controls.appendChild(newGameBtn);

    section.appendChild(controls);
    return section;
  }

  private createRecordsSection(): HTMLElement {
    const section = document.createElement('div');
    section.innerHTML = `<div class="section-title">关卡评分档案</div>`;

    const recordsList = document.createElement('div');
    recordsList.className = 'records-list';

    let hasAnyRecord = false;
    for (let i = 1; i <= 5; i++) {
      const rawRecord = this.levelRecords[i];
      const record = this.isValidLevelRecord(rawRecord) ? rawRecord : null;
      const recordItem = document.createElement('div');
      recordItem.className = `record-item${i === this.selectedLevel ? ' active-level' : ''}`;

      if (record) {
        hasAnyRecord = true;
        const displayStars = Math.min(3, Math.max(1, record.bestStars));
        const starsHtml = '⭐'.repeat(displayStars) + '☆'.repeat(3 - displayStars);
        recordItem.innerHTML = `
          <div class="record-level">
            <span class="record-level-num">第 ${i} 关</span>
            <span class="record-stars">${starsHtml}</span>
          </div>
          <div class="record-details">
            <div class="record-detail">
              <span class="record-detail-label">最佳步数</span>
              <span class="record-detail-value">${Math.max(1, record.bestSteps)}</span>
            </div>
            <div class="record-detail">
              <span class="record-detail-label">最短用时</span>
              <span class="record-detail-value">${this.formatTime(Math.max(0, record.bestTime))}</span>
            </div>
          </div>
          <div class="record-footer">
            <span class="record-time">最近通关: ${this.formatDate(record.lastClearTime)}</span>
          </div>
        `;
      } else {
        recordItem.innerHTML = `
          <div class="record-level">
            <span class="record-level-num">第 ${i} 关</span>
            <span class="record-stars record-stars-empty">未通关</span>
          </div>
          <div class="record-details record-details-empty">
            <span>暂无通关记录</span>
          </div>
        `;
      }

      recordsList.appendChild(recordItem);
    }

    section.appendChild(recordsList);

    if (hasAnyRecord) {
      const clearBtn = document.createElement('button');
      clearBtn.className = 'btn btn-danger btn-clear-records';
      clearBtn.innerHTML = '🗑️ 清空所有记录';
      clearBtn.onclick = () => this.handleClearRecords();
      section.appendChild(clearBtn);
    }

    return section;
  }

  private handleClearRecords(): void {
    if (confirm('确定要清空所有关卡评分记录吗？此操作不可恢复！')) {
      this.clearLevelRecords();
      this.currentGameRecordSaved = false;
      this.currentWinResult = null;
      this.showMessage('已清空所有关卡记录', 'info');
      this.renderPanel();
    }
  }

  private createLegendSection(): HTMLElement {
    const section = document.createElement('div');
    section.innerHTML = `<div class="section-title">图例说明</div>`;

    const legend = document.createElement('div');
    legend.className = 'legend';
    legend.innerHTML = `
      <div class="legend-item">
        <div class="legend-color" style="background: #5fa8d3;"></div>
        <div class="legend-text">🏠 菌丝起点（菌落）</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #6ab04c;"></div>
        <div class="legend-text">🍄 菌丝区域</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #c68642;"></div>
        <div class="legend-text">🪵 腐木营养源（需连接）</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #8b0000;"></div>
        <div class="legend-text">☢️ 重金属污染区（禁止）</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #2a2a4a; border: 1px dashed #7ed957;"></div>
        <div class="legend-text">⬜ 可蔓延区域（虚线框）</div>
      </div>
    `;

    section.appendChild(legend);
    return section;
  }

  private showWinModal(): void {
    if (document.querySelector('.win-modal')) return;
    if (!this.gameState || this.gameState.status !== 'won') return;

    let winResult = this.currentWinResult;
    if (!winResult) {
      winResult = this.trySaveWinRecord();
    }
    if (!winResult) {
      return;
    }

    const { steps, optimal, stars, usedTime, isNewBestSteps, isNewBestTime, isNewBestStars } = winResult;
    const starText = '⭐'.repeat(stars) + '☆'.repeat(3 - stars);

    const newRecords: string[] = [];
    if (isNewBestSteps) newRecords.push('最佳步数');
    if (isNewBestTime) newRecords.push('最短用时');
    if (isNewBestStars) newRecords.push('最高星级');
    const newRecordText = newRecords.length > 0 ? `🏆 新纪录: ${newRecords.join('、')}!` : '';

    const modal = document.createElement('div');
    modal.className = 'win-modal';

    modal.innerHTML = `
      <div class="win-modal-content">
        <div class="win-title">🎉 连接成功！</div>
        <div style="margin: 16px 0;">${starText.split('').map((s, i) => `<span class="star ${s === '⭐' ? 'filled' : ''}" style="animation-delay: ${i * 0.15}s">${s}</span>`).join('')}</div>
        <div class="win-stats">
          <div class="win-stat">
            <div class="win-stat-label">你的步数</div>
            <div class="win-stat-value">${steps}</div>
          </div>
          <div class="win-stat">
            <div class="win-stat-label">最优步数</div>
            <div class="win-stat-value">${optimal}</div>
          </div>
          <div class="win-stat">
            <div class="win-stat-label">用时</div>
            <div class="win-stat-value">${this.formatTime(Math.max(0, usedTime))}</div>
          </div>
          <div class="win-stat">
            <div class="win-stat-label">星级</div>
            <div class="win-stat-value">${stars}⭐</div>
          </div>
        </div>
        ${newRecordText ? `<div class="new-record-badge">${newRecordText}</div>` : ''}
        <div style="color: #8a8a9a; font-size: 13px; margin-bottom: 24px;">
          ${stars === 3 ? '完美！你找到了最优解！' : stars === 2 ? '表现不错，还能更优！' : '再接再厉，寻找更短的路径！'}
        </div>
        <div style="display: flex; gap: 10px; flex-direction: column;">
          ${this.selectedLevel < 5 ? `<button class="btn btn-primary" id="next-level-btn">🚀 下一关</button>` : ''}
          <button class="btn btn-secondary" id="replay-btn">🔄 再玩一次</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const nextBtn = modal.querySelector('#next-level-btn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        document.body.removeChild(modal);
        this.selectedLevel = Math.min(5, this.selectedLevel + 1);
        this.startNewGame(this.selectedLevel);
      });
    }

    const replayBtn = modal.querySelector('#replay-btn')!;
    replayBtn.addEventListener('click', () => {
      document.body.removeChild(modal);
      this.startNewGame(this.selectedLevel);
    });
  }

  private async startNewGame(level: number): Promise<void> {
    this.setProcessing(true);
    this.showMessage('正在生成新地图...', 'info');

    try {
      this.gameState = await createGame(level);
      this.hexGrid.setGameState(this.gameState);
      this.resetGameSessionState();
      this.showMessage(`第 ${level} 关开始！连接所有腐木营养源`, 'success');
      this.renderPanel();
    } catch (e) {
      this.showMessage('创建游戏失败：' + (e instanceof Error ? e.message : '未知错误'), 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private async handleCellClick(coord: HexCoord): Promise<void> {
    if (this.isProcessing || !this.gameState || this.gameState.status !== 'playing') return;

    const key = coordKey(coord);
    const cell = this.gameState.cells[key];
    if (!cell) return;

    if (cell.type === HexType.POLLUTED) {
      this.showMessage('⚠️ 不能蔓延到重金属污染区！', 'error');
      return;
    }

    this.setProcessing(true);

    try {
      this.gameState = await extendMycelium(this.gameState.id, coord);
      this.hexGrid.setGameState(this.gameState);
      this.hexGrid.showPathPreview(null);
      this.previewPathCoord = null;

      if (this.gameState.status === 'won') {
        this.trySaveWinRecord();
        this.showMessage('🎊 恭喜！成功连接所有营养源！', 'success');
      } else if (cell.type === HexType.NUTRIENT && cell.nutrientId && this.gameState.connectedNutrients.includes(cell.nutrientId)) {
        this.showMessage('✅ 成功连接一个营养源！', 'success');
      }

      this.renderPanel();
    } catch (e) {
      this.showMessage(e instanceof Error ? e.message : '操作失败', 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private handleCellHover(coord: HexCoord | null, pixel: PixelCoord | null): void {
    if (!this.gameState) return;

    if (this.tooltipEl) {
      this.tooltipEl.remove();
      this.tooltipEl = null;
    }

    if (!coord || !pixel) {
      this.hexGrid.showPathPreview(null);
      this.previewPathCoord = null;
      return;
    }

    const key = coordKey(coord);
    const cell = this.gameState.cells[key];
    if (!cell) return;

    const myceliumSet = new Set(this.gameState.myceliumCells.map(coordKey));
    if (!myceliumSet.has(key)) {
      if (cell.type !== HexType.POLLUTED) {
        const fromCoord = this.gameState.myceliumCells[this.gameState.myceliumCells.length - 1];
        const path = findPathAStar(fromCoord, coord, this.gameState.cells, this.gameState.gridRadius, [HexType.POLLUTED]);
        if (path) {
          this.hexGrid.showPathPreview(path);
          this.previewPathCoord = coord;

          this.tooltipEl = document.createElement('div');
          this.tooltipEl.className = 'hex-tooltip';
          this.tooltipEl.style.left = `${pixel.x}px`;
          this.tooltipEl.style.top = `${pixel.y}px`;
          const cellName = this.getCellDisplayName(cell);
          const reachable = this.hexGrid['reachableKeys']?.has(key) ? '（可直接蔓延）' : '';
          this.tooltipEl.textContent = `${cellName} ${reachable} • 路径长度: ${path.length - 1} 步`;
          document.body.appendChild(this.tooltipEl);
        }
      }
    }
  }

  private getCellDisplayName(cell: any): string {
    switch (cell.type) {
      case HexType.EMPTY: return '空白区域';
      case HexType.NUTRIENT: return '🪵 腐木营养源';
      case HexType.POLLUTED: return '☢️ 污染区';
      case HexType.MYCELIUM: return '🍄 菌丝区';
      case HexType.START: return '🏠 起点菌落';
      default: return '未知';
    }
  }

  private async handleUndo(): Promise<void> {
    if (!this.gameState) return;
    this.setProcessing(true);

    try {
      this.gameState = await undoMove(this.gameState.id);
      this.hexGrid.setGameState(this.gameState);
      this.hexGrid.showPathPreview(null);
      this.showMessage('↩️ 已撤销上一步', 'info');
      this.renderPanel();
    } catch (e) {
      this.showMessage(e instanceof Error ? e.message : '撤销失败', 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private async handleReset(): Promise<void> {
    if (!this.gameState) return;
    this.setProcessing(true);
    this.showMessage('正在重置...', 'info');

    try {
      this.gameState = await resetGame(this.gameState.id);
      this.hexGrid.setGameState(this.gameState);
      this.hexGrid.showPathPreview(null);
      this.resetGameSessionState();
      this.showMessage('🔄 关卡已重置', 'info');
      this.renderPanel();
    } catch (e) {
      this.showMessage(e instanceof Error ? e.message : '重置失败', 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private showMessage(text: string, type: MessageType = 'info'): void {
    this.message = { text, type };
    if (this.messageTimeout) {
      clearTimeout(this.messageTimeout);
    }
    this.renderPanel();

    if (!(type === 'success' && this.gameState?.status === 'won')) {
      this.messageTimeout = setTimeout(() => {
        this.message = null;
        this.renderPanel();
      }, 3000);
    }
  }

  private setProcessing(processing: boolean): void {
    this.isProcessing = processing;
    if (processing || this.gameState) {
      this.renderPanel();
    }
  }
}
