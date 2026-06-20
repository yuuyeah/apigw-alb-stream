# API Gateway + ALB Private Integration + Response Streaming サンプル

このリポジトリは、API Gateway REST API からプライベートサブネット上の Application Load Balancer (ALB) に VPC Link v2 経由で接続し、レスポンスストリーミングを有効化する AWS CDK サンプルです。

以前の版では、API Gateway 側の一部リソースを CDK で表現できなかったため、`scripts/setup-api-gateway.sh` から AWS CLI を呼び出していました。現在は CloudFormation/CDK で必要なプロパティを表現できるため、API Gateway、VPC Link v2、ALB プライベート統合、ストリーミング設定までを CDK スタック内で作成します。

## 現在の CDK 対応状況

2026年6月時点では、次のように CDK で実装できます。

- **VPC Link v2**: `AWS::ApiGatewayV2::VpcLink` を CDK の L1 Construct (`aws-apigatewayv2.CfnVpcLink`) として作成できます。
- **REST API の ALB プライベート統合**: `AWS::ApiGateway::Method` の `Integration.IntegrationTarget` で ALB/NLB リスナーを指定できます。
- **Response Streaming**: `aws-apigateway` の `ResponseTransferMode.STREAM` を統合オプションとして指定できます。

ただし、REST API 用の高レベル Construct (`aws-apigateway`) には VPC Link v2 + ALB 統合ターゲットをまとめて扱う L2 API がまだ十分に揃っていないため、このサンプルでは以下を組み合わせています。

1. `aws-apigatewayv2.CfnVpcLink` で VPC Link v2 を作成
2. `aws-apigateway.RestApi` / `Integration` で REST API と HTTP proxy integration を作成
3. `CfnMethod.addPropertyOverride('Integration.IntegrationTarget', ...)` で ALB リスナー ARN を設定

## 目的

このサンプルは、以下の機能を CDK のみでデプロイして検証することを目的としています。

1. **API Gateway Private Integration with ALB**
   - API Gateway REST API から Application Load Balancer (ALB) へのプライベート統合
   - VPC Link v2 を使用した完全プライベートネットワーク構成
   - 参考: [Build scalable REST APIs using Amazon API Gateway private integration with Application Load Balancer](https://aws.amazon.com/jp/blogs/compute/build-scalable-rest-apis-using-amazon-api-gateway-private-integration-with-application-load-balancer/)

2. **API Gateway Response Streaming**
   - ストリーミングレスポンスのサポート
   - リアルタイムデータ配信や AI 生成コンテンツに最適
   - 参考: [Building responsive APIs with Amazon API Gateway response streaming](https://aws.amazon.com/jp/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/)

このサンプルでは、Amazon Bedrock (Claude Haiku) を使用したストリーミングチャット API を、完全プライベートなネットワーク構成で実装しています。

## アーキテクチャ

![](./images/thumbnail.png)

### 主要コンポーネント

- **API Gateway REST API**: パブリックエンドポイント、ストリームモード有効
- **VPC Link v2**: API Gateway と ALB を接続
- **Application Load Balancer**: プライベートサブネット内に配置
- **ECS Fargate**: FastAPI アプリケーションをホスト
- **Amazon Bedrock**: Claude Haiku モデルでストリーミングレスポンス生成
- **VPC Endpoints**: NAT Gateway なしでのプライベート通信

### ネットワーク構成の特徴

- ECS Fargate と ALB は Private Isolated Subnet に配置
- NAT Gateway は作成しません
- ECR、S3、CloudWatch Logs、Bedrock Runtime への通信は VPC Endpoint を使用します
- API Gateway から ALB への通信は VPC Link v2 の Security Group から ALB の Security Group へ 80/tcp のみ許可します

## デプロイされるエンドポイント

CDK デプロイ後、`ApiEndpoint` Output に REST API のベース URL が表示されます。

- `/health`: ヘルスチェックエンドポイント
- `/stream`: Bedrock を使用したストリーミングチャット API
  - リアルタイムで Bedrock Claude Haiku の応答をストリーミング
  - SSE (Server-Sent Events) 形式でデータを返却

## 前提条件

### 必要なツール

- Node.js 18.x 以上
- AWS CDK v2
- Docker

### AWS 設定

- AWS 認証情報が設定済みであること
- Amazon Bedrock Claude Haiku モデルへのアクセス権限
  - モデル ID: `global.anthropic.claude-haiku-4-5-20251001-v1:0`
  - 利用するリージョンでモデルアクセスを有効化

## セットアップ手順

### 1. 依存関係のインストール

```bash
npm i
```

### 2. CDK スタックのデプロイ

```bash
# CDK のブートストラップ（初回のみ）
npx cdk bootstrap

# スタックのデプロイ
npx cdk deploy
```

デプロイには数分程度かかります。以下のリソースが CDK から作成されます。

- VPC (Private Isolated Subnet のみ)
- VPC Endpoints (ECR, S3, CloudWatch Logs, Bedrock Runtime)
- ECS Cluster & Fargate Service
- Application Load Balancer (Private)
- API Gateway REST API
- VPC Link v2
- REST API の ALB プライベート統合
- Response Streaming 設定
- Security Groups

> 以前必要だった `scripts/setup-api-gateway.sh` の実行は不要です。API Gateway 関連リソースも `npx cdk deploy` で作成されます。

## 使用方法

### API エンドポイントの確認

`npx cdk deploy` 完了後、CloudFormation Output に以下のような `ApiEndpoint` が表示されます。

```text
https://{api-id}.execute-api.{region}.amazonaws.com/test/
```

以降の例では、この URL を `API_ENDPOINT` として扱います。

```bash
export API_ENDPOINT="https://{api-id}.execute-api.{region}.amazonaws.com/test"
```

### ヘルスチェック

```bash
curl "$API_ENDPOINT/health"
```

レスポンス例:

```json
{"status":"healthy"}
```

### ストリーミング API の呼び出し

```bash
curl -X POST "$API_ENDPOINT/stream" \
  -H "Content-Type: application/json" \
  -d '{"message": "こんにちは"}' \
  --no-buffer
```

レスポンス例（ストリーミング）:

```text
data: こんにちは

data: ！

data: 何

data: か

data: お

data: 手伝い

...
```

## プロジェクト構成

```text
.
├── bin/
│   └── apigw-alb-stream.ts          # CDK アプリケーションのエントリーポイント
├── lib/
│   ├── apigw-alb-stream-stack.ts    # メインスタック定義
│   └── constructs/
│       └── ecs-app-construct.ts     # ECS/ALB 構成のコンストラクト
├── app/
│   ├── app.py                       # FastAPI アプリケーション
│   ├── Dockerfile                   # コンテナイメージ定義
│   └── requirements.txt             # Python 依存関係
├── cdk.json                         # CDK 設定
└── package.json                     # Node.js 依存関係
```

### 主要ファイル

- **lib/apigw-alb-stream-stack.ts**: VPC、VPC Endpoints、ECS/ALB、VPC Link v2、API Gateway REST API、ストリーミング統合を定義
- **lib/constructs/ecs-app-construct.ts**: ECS Fargate、内部 ALB、ALB Listener、Target Group の構成を定義
- **app/app.py**: Bedrock API を呼び出す FastAPI アプリケーション

## 技術スタック

### インフラストラクチャ

- **AWS CDK**: TypeScript

### アプリケーション

- **言語**: Python 3.12
- **フレームワーク**: FastAPI
- **AWS SDK**: boto3

### AWS サービス

- Amazon API Gateway (REST API)
- Amazon VPC (VPC Link v2)
- Elastic Load Balancing (Application Load Balancer)
- Amazon ECS (Fargate)
- Amazon ECR
- Amazon Bedrock
- Amazon CloudWatch Logs

## クリーンアップ

CDK スタックを削除すると、API Gateway、VPC Link v2、ECS/ALB、VPC など、このサンプルで作成したリソースをまとめて削除できます。

```bash
npx cdk destroy
```

確認プロンプトで `y` を入力してください。

## 参考リンク

- [AWS Compute Blog: Build scalable REST APIs using Amazon API Gateway private integration with Application Load Balancer](https://aws.amazon.com/jp/blogs/compute/build-scalable-rest-apis-using-amazon-api-gateway-private-integration-with-application-load-balancer/)
- [AWS Compute Blog: Building responsive APIs with Amazon API Gateway response streaming](https://aws.amazon.com/jp/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/)
- [Amazon API Gateway Developer Guide: Set up VPC links V2 in API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-vpc-links-v2.html)
- [AWS CloudFormation: AWS::ApiGateway::Method Integration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-apigateway-method-integration.html)
- [AWS CDK API Reference: Amazon API Gateway Construct Library](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigateway-readme.html)
