/**
 * Copyright(c) Live2D Inc. All rights reserved.
 *
 * Use of this source code is governed by the Live2D Open Software license
 * that can be found at https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html.
 */

import { CubismDefaultParameterId } from '@framework/cubismdefaultparameterid';
import { CubismModelSettingJson } from '@framework/cubismmodelsettingjson';
import {
  BreathParameterData,
  CubismBreath
} from '@framework/effect/cubismbreath';
import { CubismEyeBlink } from '@framework/effect/cubismeyeblink';
import { CubismIdHandle } from '@framework/id/cubismid';
import { CubismFramework } from '@framework/live2dcubismframework';
import { CubismMatrix44 } from '@framework/math/cubismmatrix44';
import { CubismUserModel } from '@framework/model/cubismusermodel';
import {
  ACubismMotion,
  BeganMotionCallback,
  FinishedMotionCallback
} from '@framework/motion/acubismmotion';
import {
  CubismMotionQueueEntryHandle,
  InvalidMotionQueueEntryHandleValue
} from '@framework/motion/cubismmotionqueuemanager';
import { csmMap } from '@framework/type/csmmap';
import { csmRect } from '@framework/type/csmrectf';
import { csmString } from '@framework/type/csmstring';
import { csmVector } from '@framework/type/csmvector';
import {
  CSM_ASSERT,
  CubismLogError,
  CubismLogInfo
} from '@framework/utils/cubismdebug';

import * as LAppDefine from './lappdefine';
import { LAppPal } from './lapppal';
import { CubismMoc } from '@framework/model/cubismmoc';
import { LAppSubdelegate } from './lappsubdelegate';
import { createRobotAppearance } from './custom-rig/appearance.mjs';

export type AvatarActivity = 'Idle' | 'Listening' | 'Thinking' | 'Speaking';

/**
 * ユーザーが実際に使用するモデルの実装クラス<br>
 * モデル生成、機能コンポーネント生成、更新処理とレンダリングの呼び出しを行う。
 */
export class LAppModel extends CubismUserModel {
  private robotAppearance?: ReturnType<typeof createRobotAppearance>;
  private robotMotion?: AvatarActivity | 'Greeting';
  private robotMotionStartedAt = 0;

  public async loadAssets(dir: string, fileName: string): Promise<void> {
    this._modelHomeDir = dir;
    const manifest = await this.fetchAsset(fileName);
    this.signal.throwIfAborted();
    this._modelSetting = new CubismModelSettingJson(manifest, manifest.byteLength);
    const setting = this._modelSetting;

    const modelFile = setting.getModelFileName();
    if (!modelFile) throw new Error('Live2D model file is missing');
    // Fetch independent assets together. Only bind textures after the renderer is initialized.
    const textureManager = this._subdelegate.getTextureManager();
    const textureFiles = Array.from({ length: setting.getTextureCount() }, (_, i) => setting.getTextureFileName(i));
    const physicsFile = setting.getPhysicsFileName();
    const poseFile = setting.getPoseFileName();
    const userDataFile = setting.getUserDataFile();
    const groups = Array.from({ length: setting.getMotionGroupCount() }, (_, i) => setting.getMotionGroupName(i));
    const motions = groups.flatMap(group => Array.from({ length: setting.getMotionCount(group) }, (_, index) => ({
      group, index, file: setting.getMotionFileName(group, index),
    })));
    const expressions = Array.from({ length: setting.getExpressionCount() }, (_, i) => i);
    const [model, textures, rig, physics, pose, userData, motionData, expressionData] = await Promise.all([
      this.fetchAsset(modelFile),
      Promise.all(textureFiles.map(path => path ? textureManager.load(dir + path, this.signal) : null)),
      this.useRobotAppearance ? Promise.all([
        this.fetchAsset('appearance.json'), this.fetchAsset('reference-mesh.json'),
      ]) : null,
      physicsFile ? this.fetchAsset(physicsFile) : null,
      poseFile ? this.fetchAsset(poseFile) : null,
      userDataFile ? this.fetchAsset(userDataFile) : null,
      Promise.all(motions.map(({ file }) => this.fetchAsset(file))),
      Promise.all(expressions.map(i => this.fetchAsset(setting.getExpressionFileName(i)))),
    ]);
    this.signal.throwIfAborted();
    this.loadModel(model, this._mocConsistency);
    if (!this._model) throw new Error('Live2D model could not be initialized');

    expressionData.forEach((data, index) => {
      const name = setting.getExpressionName(index);
      this._expressions.setValue(name, this.loadExpression(data, data.byteLength, name));
    });
    if (physics) this.loadPhysics(physics, physics.byteLength);
    if (pose) this.loadPose(pose, pose.byteLength);
    if (userData) this.loadUserData(userData, userData.byteLength);

    const eyeBlinkCount = setting.getEyeBlinkParameterCount();
    if (eyeBlinkCount && !this.useRobotAppearance) this._eyeBlink = CubismEyeBlink.create(setting);
    for (let i = 0; i < eyeBlinkCount; i++) {
      this._eyeBlinkIds.pushBack(setting.getEyeBlinkParameterId(i));
    }
    for (let i = 0; i < setting.getLipSyncParameterCount(); i++) {
      this._lipSyncIds.pushBack(setting.getLipSyncParameterId(i));
    }

    if (rig) {
      const [appearance, mesh] = rig;
      const text = new TextDecoder();
      this.robotAppearance = createRobotAppearance(
        this._model.getModel(), JSON.parse(text.decode(appearance)), JSON.parse(text.decode(mesh))
      );
    } else {
      this.setupBreath();
    }
    const layout = new csmMap<string, number>();
    setting.getLayoutMap(layout);
    this._modelMatrix.setupFromLayout(layout);

    motions.forEach(({ group, index }, i) => this.registerMotion(group, index, motionData[i]));
    this._model.saveParameters();
    this._motionManager.stopAllMotions();

    this.createRenderer();
    const renderer = this.getRenderer();
    renderer.startUp(this._subdelegate.getGlManager().getGl());
    renderer.setIsPremultipliedAlpha(true);
    textures.forEach((texture, index) => {
      if (texture) renderer.bindTexture(index, texture);
    });
    this._initialized = true;
  }

  private async fetchAsset(fileName: string): Promise<ArrayBuffer> {
    const path = this._modelHomeDir + fileName;
    const response = await fetch(path, { signal: this.signal });
    if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
    const data = await response.arrayBuffer();
    this.signal.throwIfAborted();
    return data;
  }

  private setupBreath(): void {
    this._breath = CubismBreath.create();
    const breathParameters: csmVector<BreathParameterData> = new csmVector();
    breathParameters.pushBack(
      new BreathParameterData(this._idParamAngleX, 0.0, 15.0, 6.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(this._idParamAngleY, 0.0, 8.0, 3.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(this._idParamAngleZ, 0.0, 10.0, 5.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(this._idParamBodyAngleX, 0.0, 4.0, 15.5345, 0.5)
    );
    breathParameters.pushBack(
      new BreathParameterData(
        CubismFramework.getIdManager().getId(
          CubismDefaultParameterId.ParamBreath
        ),
        0.5,
        0.5,
        3.2345,
        1
      )
    );

    this._breath.setParameters(breathParameters);
  }

  /**
   * 更新
   */
  public update(): void {
    if (!this._initialized) return;

    const deltaTimeSeconds: number = LAppPal.getDeltaTime();
    this._userTimeSeconds += deltaTimeSeconds;
    if (this.robotAppearance) {
      this.updateRobot(deltaTimeSeconds, this.robotAppearance);
      return;
    }

    this._dragManager.update(deltaTimeSeconds);
    this._dragX = this._dragManager.getX();
    this._dragY = this._dragManager.getY();

    // モーションによるパラメータ更新の有無
    let motionUpdated = false;

    //--------------------------------------------------------------------------
    this._model.loadParameters(); // 前回セーブされた状態をロード
    if (this._motionManager.isFinished()) {
      // モーションの再生がない場合、待機モーションの中からランダムで再生する
      this.startRandomMotion(
        LAppDefine.MotionGroupIdle,
        LAppDefine.PriorityIdle
      );
    } else {
      motionUpdated = this._motionManager.updateMotion(
        this._model,
        deltaTimeSeconds
      ); // モーションを更新
    }
    this._model.saveParameters(); // 状態を保存
    //--------------------------------------------------------------------------

    // まばたき
    if (!motionUpdated) {
      if (this._eyeBlink != null) {
        // メインモーションの更新がないとき
        this._eyeBlink.updateParameters(this._model, deltaTimeSeconds); // 目パチ
      }
    }

    if (this._expressionManager != null) {
      this._expressionManager.updateMotion(this._model, deltaTimeSeconds); // 表情でパラメータ更新（相対変化）
    }

    // ドラッグによる変化
    // ドラッグによる顔の向きの調整
    this._model.addParameterValueById(this._idParamAngleX, this._dragX * 30); // -30から30の値を加える
    this._model.addParameterValueById(this._idParamAngleY, this._dragY * 30);
    this._model.addParameterValueById(
      this._idParamAngleZ,
      this._dragX * this._dragY * -30
    );

    // ドラッグによる体の向きの調整
    this._model.addParameterValueById(
      this._idParamBodyAngleX,
      this._dragX * 10
    ); // -10から10の値を加える

    // ドラッグによる目の向きの調整
    this._model.addParameterValueById(this._idParamEyeBallX, this._dragX); // -1から1の値を加える
    this._model.addParameterValueById(this._idParamEyeBallY, this._dragY);

    // 呼吸など
    if (this._breath != null) {
      this._breath.updateParameters(this._model, deltaTimeSeconds);
    }

    // 物理演算の設定
    if (this._physics != null) {
      this._physics.evaluate(this._model, deltaTimeSeconds);
    }

    // リップシンクの設定
    if (this._lipsync) {
      const value = this.getMouthOpen();
      for (let i = 0; i < this._lipSyncIds.getSize(); ++i) {
        this._model.addParameterValueById(this._lipSyncIds.at(i), value, 0.8);
      }
    }

    // ポーズの設定
    if (this._pose != null) {
      this._pose.updateParameters(this._model, deltaTimeSeconds);
    }

    this._model.update();
  }

  public triggerRobotGreeting(): void {
    if (!this.robotAppearance || !this._initialized) return;
    if (this.getActivity() !== 'Idle') return;
    this.startMotion('Greeting', 0, LAppDefine.PriorityForce);
    this.robotMotion = 'Greeting';
    this.robotMotionStartedAt = this._userTimeSeconds;
  }

  private updateRobot(deltaTimeSeconds: number, applyAppearance: ReturnType<typeof createRobotAppearance>): void {
    let group: AvatarActivity | 'Greeting' = this.getActivity();
    if (group === 'Idle' && (!this.robotMotion || (
      this.robotMotion === 'Greeting' && !this._motionManager.isFinished()
    ))) {
      group = 'Greeting';
    }
    this._dragManager.update(deltaTimeSeconds);
    this._dragX = this._dragManager.getX();
    this._dragY = this._dragManager.getY();

    this._model.loadParameters();
    if (group !== this.robotMotion) {
      this.startMotion(group, 0, LAppDefine.PriorityForce);
      this.robotMotion = group;
      this.robotMotionStartedAt = this._userTimeSeconds;
    }
    this._motionManager.updateMotion(this._model, deltaTimeSeconds);
    this._model.saveParameters();

    // Gentle living idle sway + smooth pointer look-at so the character feels alive even at rest.
    const t = this._userTimeSeconds;
    if (group === 'Idle') {
      const swayZ = Math.sin(t * 1.15) * 4.2;
      const swayX = Math.sin(t * 0.72) * 3.5;
      const swayY = Math.sin(t * 1.45) * 2.2;
      this._model.addParameterValueById(this._idParamAngleX, swayX);
      this._model.addParameterValueById(this._idParamAngleY, swayY);
      this._model.addParameterValueById(this._idParamAngleZ, swayZ);
      this._model.addParameterValueById(this._idParamBodyAngleZ, Math.sin(t * 1.15 - 0.5) * 2.2);
      this._model.addParameterValueById(this._idParamBreath, 0.5 + 0.45 * Math.sin(t * 1.85));
    }
    this._model.addParameterValueById(this._idParamAngleX, this._dragX * 14);
    this._model.addParameterValueById(this._idParamAngleY, this._dragY * 10);
    this._model.addParameterValueById(this._idParamAngleZ, this._dragX * -5);
    this._model.addParameterValueById(this._idParamEyeBallX, this._dragX * 0.75);
    this._model.addParameterValueById(this._idParamEyeBallY, this._dragY * 0.65);

    // The recorded motion curves drive the body. The active audio alone drives the mouth.
    for (let i = 0; i < this._lipSyncIds.getSize(); i++) {
      const id = this._lipSyncIds.at(i);
      const open = id === this.robotMouthOpenId ? this.getMouthOpen() : 0;
      this._model.setParameterValueById(id, open);
    }
    applyAppearance(this._userTimeSeconds * 1000, {
      activity: group,
      elapsedSeconds: this._userTimeSeconds - this.robotMotionStartedAt,
    });
  }

  /**
   * 引数で指定したモーションの再生を開始する
   * @param group モーショングループ名
   * @param no グループ内の番号
   * @param priority 優先度
   * @param onFinishedMotionHandler モーション再生終了時に呼び出されるコールバック関数
   * @return 開始したモーションの識別番号を返す。個別のモーションが終了したか否かを判定するisFinished()の引数で使用する。開始できない時は[-1]
   */
  public startMotion(
    group: string,
    no: number,
    priority: number,
    onFinishedMotionHandler?: FinishedMotionCallback,
    onBeganMotionHandler?: BeganMotionCallback
  ): CubismMotionQueueEntryHandle {
    const motion = this._motions.getValue(`${group}_${no}`);
    if (!motion) return InvalidMotionQueueEntryHandleValue;

    if (priority == LAppDefine.PriorityForce) {
      this._motionManager.setReservePriority(priority);
    } else if (!this._motionManager.reserveMotion(priority)) {
      if (this._debugMode) {
        LAppPal.printMessage("[APP]can't start motion.");
      }
      return InvalidMotionQueueEntryHandleValue;
    }

    motion.setBeganMotionHandler(onBeganMotionHandler);
    motion.setFinishedMotionHandler(onFinishedMotionHandler);

    if (this._debugMode) {
      LAppPal.printMessage(`[APP]start motion: [${group}_${no}`);
    }
    return this._motionManager.startMotionPriority(
      motion,
      false,
      priority
    );
  }

  /**
   * ランダムに選ばれたモーションの再生を開始する。
   * @param group モーショングループ名
   * @param priority 優先度
   * @param onFinishedMotionHandler モーション再生終了時に呼び出されるコールバック関数
   * @return 開始したモーションの識別番号を返す。個別のモーションが終了したか否かを判定するisFinished()の引数で使用する。開始できない時は[-1]
   */
  public startRandomMotion(
    group: string,
    priority: number,
    onFinishedMotionHandler?: FinishedMotionCallback,
    onBeganMotionHandler?: BeganMotionCallback
  ): CubismMotionQueueEntryHandle {
    if (this._modelSetting.getMotionCount(group) == 0) {
      return InvalidMotionQueueEntryHandleValue;
    }

    const no: number = Math.floor(
      Math.random() * this._modelSetting.getMotionCount(group)
    );

    return this.startMotion(
      group,
      no,
      priority,
      onFinishedMotionHandler,
      onBeganMotionHandler
    );
  }

  /**
   * 引数で指定した表情モーションをセットする
   *
   * @param expressionId 表情モーションのID
   */
  public setExpression(expressionId: string): void {
    const motion: ACubismMotion = this._expressions.getValue(expressionId);

    if (this._debugMode) {
      LAppPal.printMessage(`[APP]expression: [${expressionId}]`);
    }

    if (motion != null) {
      this._expressionManager.startMotion(motion, false);
    } else {
      if (this._debugMode) {
        LAppPal.printMessage(`[APP]expression[${expressionId}] is null`);
      }
    }
  }

  /**
   * ランダムに選ばれた表情モーションをセットする
   */
  public setRandomExpression(): void {
    if (this._expressions.getSize() == 0) {
      return;
    }

    const no: number = Math.floor(Math.random() * this._expressions.getSize());

    for (let i = 0; i < this._expressions.getSize(); i++) {
      if (i == no) {
        const name: string = this._expressions._keyValues[i].first;
        this.setExpression(name);
        return;
      }
    }
  }

  /**
   * イベントの発火を受け取る
   */
  public motionEventFired(eventValue: csmString): void {
    CubismLogInfo('{0} is fired on LAppModel!!', eventValue.s);
  }

  /**
   * 当たり判定テスト
   * 指定ＩＤの頂点リストから矩形を計算し、座標をが矩形範囲内か判定する。
   *
   * @param hitArenaName  当たり判定をテストする対象のID
   * @param x             判定を行うX座標
   * @param y             判定を行うY座標
   */
  public hitTest(hitArenaName: string, x: number, y: number): boolean {
    // 透明時は当たり判定無し。
    if (this._opacity < 1) {
      return false;
    }

    const count: number = this._modelSetting.getHitAreasCount();

    for (let i = 0; i < count; i++) {
      if (this._modelSetting.getHitAreaName(i) == hitArenaName) {
        const drawId: CubismIdHandle = this._modelSetting.getHitAreaId(i);
        return this.isHit(drawId, x, y);
      }
    }

    return false;
  }

  /**
   * モーションデータをグループ名から一括でロードする。
   * モーションデータの名前は内部でModelSettingから取得する。
   *
   * @param group モーションデータのグループ名
   */
  private registerMotion(group: string, index: number, data: ArrayBuffer): void {
    const name = `${group}_${index}`;
    const motion = this.loadMotion(data, data.byteLength, name, null, null, this._modelSetting, group, index);
    if (!motion) throw new Error(`Could not create Live2D motion ${name}`);
    if (this.useRobotAppearance) {
      motion.setIsLoop(group !== 'Greeting');
      motion.setIsLoopFadeIn(false);
    }
    motion.setEffectIds(this._eyeBlinkIds, this._lipSyncIds);
    this._motions.setValue(name, motion);
  }

  public override release(): void {
    super.release();
    this._modelSetting?.release();
    for (const motions of [this._motions, this._expressions]) {
      for (let i = 0; i < motions.getSize(); i++) {
        const motion = motions._keyValues[i].second;
        if (motion) ACubismMotion.delete(motion);
      }
      motions.clear();
    }
  }

  /**
   * モデルを描画する処理。モデルを描画する空間のView-Projection行列を渡す。
   */
  public doDraw(): void {
    if (this._model == null) return;

    // キャンバスサイズを渡す
    const canvas = this._subdelegate.getCanvas();
    const viewport: number[] = [0, 0, canvas.width, canvas.height];

    this.getRenderer().setRenderState(
      this._subdelegate.getFrameBuffer(),
      viewport
    );
    // This canvas belongs exclusively to Cubism. No other renderer needs its GL state restored.
    this.getRenderer().doDrawModel();
  }

  /**
   * モデルを描画する処理。モデルを描画する空間のView-Projection行列を渡す。
   */
  public draw(matrix: CubismMatrix44): void {
    if (!this._initialized) return;
    matrix.multiplyByMatrix(this._modelMatrix);
    this.getRenderer().setMvpMatrix(matrix);
    this.doDraw();
    if (!this.firstFrame) {
      this.firstFrame = true;
      this.onReady();
    }
  }

  public async hasMocConsistencyFromFile() {
    CSM_ASSERT(this._modelSetting.getModelFileName().localeCompare(``));

    // CubismModel
    if (this._modelSetting.getModelFileName() != '') {
      const modelFileName = this._modelSetting.getModelFileName();

      const response = await fetch(`${this._modelHomeDir}${modelFileName}`);
      const arrayBuffer = await response.arrayBuffer();

      this._consistency = CubismMoc.hasMocConsistency(arrayBuffer);

      if (!this._consistency) {
        CubismLogInfo('Inconsistent MOC3.');
      } else {
        CubismLogInfo('Consistent MOC3.');
      }

      return this._consistency;
    } else {
      LAppPal.printMessage('Model data does not exist.');
    }
  }

  public setSubdelegate(subdelegate: LAppSubdelegate): void {
    this._subdelegate = subdelegate;
  }

  /**
   * コンストラクタ
   */
  public constructor(
    private readonly signal: AbortSignal,
    private readonly getMouthOpen: () => number,
    private readonly onReady: () => void,
    public readonly useRobotAppearance: boolean,
    private readonly getActivity: () => AvatarActivity
  ) {
    super();

    this._modelSetting = null;
    this._modelHomeDir = null;
    this._userTimeSeconds = 0.0;

    this._eyeBlinkIds = new csmVector<CubismIdHandle>();
    this._lipSyncIds = new csmVector<CubismIdHandle>();

    this._motions = new csmMap<string, ACubismMotion>();
    this._expressions = new csmMap<string, ACubismMotion>();

    this._hitArea = new csmVector<csmRect>();
    this._userArea = new csmVector<csmRect>();

    this._idParamAngleX = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamAngleX
    );
    this._idParamAngleY = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamAngleY
    );
    this._idParamAngleZ = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamAngleZ
    );
    this._idParamEyeBallX = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamEyeBallX
    );
    this._idParamEyeBallY = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamEyeBallY
    );
    this._idParamBodyAngleX = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamBodyAngleX
    );
    this._idParamBodyAngleZ = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamBodyAngleZ
    );
    this._idParamBreath = CubismFramework.getIdManager().getId(
      CubismDefaultParameterId.ParamBreath
    );
    this.robotMouthOpenId = CubismFramework.getIdManager().getId(CubismDefaultParameterId.ParamMouthOpenY);

    if (LAppDefine.MOCConsistencyValidationEnable) {
      this._mocConsistency = true;
    }

    this._consistency = false;
  }

  private _subdelegate: LAppSubdelegate;

  _modelSetting: CubismModelSettingJson; // モデルセッティング情報
  _modelHomeDir: string; // モデルセッティングが置かれたディレクトリ
  _userTimeSeconds: number; // デルタ時間の積算値[秒]

  _eyeBlinkIds: csmVector<CubismIdHandle>; // モデルに設定された瞬き機能用パラメータID
  _lipSyncIds: csmVector<CubismIdHandle>; // モデルに設定されたリップシンク機能用パラメータID

  _motions: csmMap<string, ACubismMotion>; // 読み込まれているモーションのリスト
  _expressions: csmMap<string, ACubismMotion>; // 読み込まれている表情のリスト

  _hitArea: csmVector<csmRect>;
  _userArea: csmVector<csmRect>;

  _idParamAngleX: CubismIdHandle; // パラメータID: ParamAngleX
  _idParamAngleY: CubismIdHandle; // パラメータID: ParamAngleY
  _idParamAngleZ: CubismIdHandle; // パラメータID: ParamAngleZ
  _idParamEyeBallX: CubismIdHandle; // パラメータID: ParamEyeBallX
  _idParamEyeBallY: CubismIdHandle; // パラメータID: ParamEyeBAllY
  _idParamBodyAngleX: CubismIdHandle; // パラメータID: ParamBodyAngleX
  _idParamBodyAngleZ: CubismIdHandle;
  _idParamBreath: CubismIdHandle;

  private firstFrame = false;
  private readonly robotMouthOpenId: CubismIdHandle;
  _consistency: boolean; // MOC3一貫性チェック管理用
}
